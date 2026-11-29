import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { AnyFusionConfigurationV2, ConfigurationSnapshot, ExecutorRuntimeConfiguration } from './types.js';
import { buildExecutorCapabilityManual } from '../routing/executor-capability-manual.js';
import { restoreWriteAccess } from '../utils/directory-pointer.js';

type RuntimeRenderConfiguration = Pick<AnyFusionConfigurationV2, 'providers' | 'models' | 'agentClasses'>;

const CURRENT_FILE = 'current';

/**
 * Renders the revision-pinned agent runtime configuration under
 * generated/agent-runtime/<revisionId>/ and atomically switches the `current`
 * pointer. Planner and Executor homes read from `current` so a new activation
 * takes effect for new Planner sessions and new attempts without touching the
 * immutable per-revision directories.
 */
export class AgentRuntimeRenderer {
  constructor(private readonly generatedRoot: string) {}

  async render(
    snapshot: ConfigurationSnapshot,
    options: { activateCurrent?: boolean } = {},
  ): Promise<string> {
    const target = join(this.generatedRoot, snapshot.revisionId);
    const tmp = `${target}.tmp-${randomUUID()}`;
    await mkdir(tmp, { recursive: true });
    try {
      await this.renderPlanner(snapshot.config, tmp);
      await this.renderPi(snapshot.config, tmp);
      await this.renderExecutorCapabilityManuals(snapshot, tmp);
      // Per-revision trees are deliberately immutable (ConfigurationCompiler
      // #makeImmutable: 0o555 directories, 0o444 files). Restore write access
      // before removal — a plain recursive rm fails with EACCES when the
      // startup refresh rebuilds the still-active revision.
      await restoreWriteAccess(target);
      await rm(target, { recursive: true, force: true });
      await rename(tmp, target);
      if (options.activateCurrent !== false) {
        await this.pointCurrent(snapshot.revisionId);
      }
    } catch (error) {
      await rm(tmp, { recursive: true, force: true });
      throw error;
    }
    return target;
  }

  async activateCurrent(revisionId: string): Promise<void> {
    await this.pointCurrent(revisionId);
  }

  async currentRevisionId(): Promise<string | null> {
    try {
      const value = await readFile(join(this.generatedRoot, CURRENT_FILE), 'utf8');
      const trimmed = value.trim();
      return trimmed ? trimmed : null;
    } catch {
      return null;
    }
  }

  /** Resolves a runtime home under the current generated revision, or null. */
  async currentPath(segment: string): Promise<string | null> {
    const revisionId = await this.currentRevisionId();
    return revisionId ? join(this.generatedRoot, revisionId, segment) : null;
  }

  private async pointCurrent(revisionId: string): Promise<void> {
    const tmp = join(this.generatedRoot, `.${CURRENT_FILE}.tmp`);
    await writeFile(tmp, `${revisionId}\n`, 'utf8');
    await rename(tmp, join(this.generatedRoot, CURRENT_FILE));
  }

  private async renderPlanner(config: RuntimeRenderConfiguration, root: string): Promise<void> {
    const planner = join(root, 'planner');
    await mkdir(planner, { recursive: true });
    await writeFile(join(planner, 'models.json'), `${JSON.stringify(buildModelsJson(config), null, 2)}\n`, 'utf8');
    await writeFile(join(planner, 'settings.json'), `${JSON.stringify(buildSettingsJson(config, 'planner'), null, 2)}\n`, 'utf8');
  }

  private async renderPi(config: RuntimeRenderConfiguration, root: string): Promise<void> {
    const agent = join(root, 'pi-home', '.pi', 'agent');
    await mkdir(agent, { recursive: true });
    await writeFile(join(agent, 'models.json'), `${JSON.stringify(buildModelsJson(config), null, 2)}\n`, 'utf8');
    const { defaultProvider, defaultModel, enabledModels, ...sharedSettings } = buildSettingsJson(config, '');
    await writeFile(join(agent, 'settings.json'), `${JSON.stringify(sharedSettings, null, 2)}\n`, 'utf8');
  }



  private async renderExecutorCapabilityManuals(
    snapshot: ConfigurationSnapshot,
    root: string,
  ): Promise<void> {
    await Promise.all(Object.entries(snapshot.config.agentClasses)
      .filter(([, agentClass]) => agentClass.kind === 'executor' && agentClass.enabled)
      .map(async ([agentClassRef, agentClass]) => {
        const executorRoot = join(root, 'executors', agentClassRef);
        await mkdir(executorRoot, { recursive: true });
        const manual = buildExecutorCapabilityManual({
          agentClassRef,
          agentClass,
          models: snapshot.config.models,
          providers: snapshot.config.providers,
          harness: snapshot.config.harnesses[agentClass.harnessRef],
          configurationRevision: snapshot.revisionId,
        });
        await writeFile(join(executorRoot, 'CAPABILITY.md'), manual.markdown, 'utf8');
      }));
  }
}

// Keep generated catalogs deterministic for stable diffs and audit output. Use
// code point order so host locale cannot change the rendered order.
function compareRefs([left]: [string, unknown], [right]: [string, unknown]): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function enabledProviders(config: RuntimeRenderConfiguration): Array<[string, AnyFusionConfigurationV2['providers'][string]]> {
  return Object.entries(config.providers)
    .filter(([, provider]) => provider.enabled)
    .sort(compareRefs);
}

function enabledModelsFor(config: RuntimeRenderConfiguration, providerRef: string) {
  return Object.entries(config.models)
    .filter(([, model]) => model.enabled && model.providerRef === providerRef)
    .sort(compareRefs);
}

function isZaiCompatibleBaseUrl(baseUrl: string): boolean {
  const normalized = baseUrl.trim().toLowerCase();
  return normalized.includes('api.z.ai') || normalized.includes('open.bigmodel.cn');
}

/** Kimi For Coding (api.kimi.com) shares Moonshot's strict request format: it
 *  rejects the OpenAI-authored `developer` role with 400. Upstream Pi handles
 *  api.moonshot.* but not api.kimi.com, so the compat override is injected
 *  here for every model on that endpoint. */
function isKimiFamilyBaseUrl(baseUrl: string): boolean {
  const normalized = baseUrl.trim().toLowerCase();
  return normalized.includes('api.kimi.com') || normalized.includes('api.moonshot.');
}

function buildPlannerModelEntry(
  provider: AnyFusionConfigurationV2['providers'][string],
  model: AnyFusionConfigurationV2['models'][string],
): Record<string, unknown> {
  const entry: Record<string, unknown> = {
    id: model.modelId,
    reasoning: model.reasoning !== 'disabled',
    input: model.capabilities.includes('vision') ? ['text', 'image'] : ['text'],
  };
  // Pi auto-detects Z.ai/GLM's `thinking` protocol from the endpoint. An
  // explicit OpenAI `reasoning_effort` override breaks GLM tool-call turns.
  if (provider.protocol === 'openai-compatible' && !isZaiCompatibleBaseUrl(provider.baseUrl)) {
    const compat: Record<string, unknown> = {
      supportsReasoningEffort: model.reasoning === 'high' || model.reasoning === 'medium',
    };
    // Kimi 端点拒绝 `developer` 角色：显式关掉，压过上游的"按端点猜测"。
    if (isKimiFamilyBaseUrl(provider.baseUrl)) {
      compat.supportsDeveloperRole = false;
    }
    entry.compat = compat;
  }
  return entry;
}

function apiKeyVariable(
  providerRef: string,
  providerCount: number,
  protocol: AnyFusionConfigurationV2['providers'][string]['protocol'],
): string {
  const prefix = protocol === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY';
  return providerCount === 1
    ? `$${prefix}`
    : `$${prefix}__${providerRef.toUpperCase().replace(/[^A-Z0-9_]/g, '_')}`;
}

export function buildModelsJson(config: RuntimeRenderConfiguration): Record<string, unknown> {
  const providers = enabledProviders(config);
  const providerEntries: Record<string, unknown> = {};
  for (const [ref, provider] of providers) {
    providerEntries[ref] = {
      baseUrl: provider.baseUrl,
      api: provider.protocol === 'anthropic' ? 'anthropic-messages'
        : provider.protocol === 'openai-responses' ? 'openai-responses' : 'openai-completions',
      apiKey: apiKeyVariable(ref, providers.length, provider.protocol),
      models: enabledModelsFor(config, ref)
        .map(([, model]) => buildPlannerModelEntry(provider, model)),
    };
  }
  return { providers: providerEntries };
}

function resolveModelRef(config: RuntimeRenderConfiguration, agentClassId: string): string | null {
  const agentClass = config.agentClasses[agentClassId];
  if (!agentClass) return null;
  const policy = agentClass.modelPolicy;
  if (policy.mode === 'fixed') return policy.modelRef;
  return policy.defaultModelRef ?? policy.allowedModelRefs[0] ?? null;
}

export function buildSettingsJson(config: RuntimeRenderConfiguration, agentClassId: string): Record<string, unknown> {
  const providers = enabledProviders(config);
  const defaultModelRef = resolveModelRef(config, agentClassId);
  const defaultModel = defaultModelRef ? config.models[defaultModelRef] : null;
  const defaultProviderRef = defaultModel?.providerRef ?? providers[0]?.[0] ?? '';
  const agentClass = config.agentClasses[agentClassId];
  // Manager (planner) coordinates decomposition, routing and synthesis rather than
  // deep single-node implementation; high reasoning routinely spends 100s+ rehearsing
  // the full solution before emitting a DAG. Keep Executors at high while defaulting
  // the Manager to medium.
  const defaultThinkingLevel = agentClass?.kind === 'planner' || agentClassId === 'planner'
    ? 'medium'
    : 'high';
  return {
    defaultProvider: defaultProviderRef,
    defaultModel: defaultModel?.modelId ?? '',
    quietStartup: true,
    defaultProjectTrust: 'always',
    enableSkillCommands: false,
    defaultThinkingLevel,
    enabledModels: providers.flatMap(([ref]) =>
      enabledModelsFor(config, ref).map(([, model]) => `${ref}/${model.modelId}`),
    ),
  };
}



/**
 * 同步解析当前 generated runtime home 的子目录。
 * 读取 generatedRoot/current 得到当前 revisionId，返回 generatedRoot/<revisionId>/<subdir>。
 * current 缺失或目录未渲染时返回 null（调用方回退到环境变量/默认值）。
 */
export function resolveCurrentRuntimeHome(generatedRoot: string, subdir: string): string | undefined {
  try {
    const revisionId = readFileSync(join(generatedRoot, 'current'), 'utf8').trim();
    if (!revisionId) return undefined;
    return join(generatedRoot, revisionId, subdir);
  } catch {
    return undefined;
  }
}

export function resolveRevisionRuntimeHome(
  generatedRoot: string,
  revisionId: string | undefined,
  subdir: string,
): string | undefined {
  if (!revisionId) return undefined;
  const path = join(generatedRoot, revisionId, subdir);
  return existsSync(path) ? path : undefined;
}

/** Expected values come from the authorized revision, scoped to this attempt. */
export function executorRuntimeConfiguration(
  config: RuntimeRenderConfiguration,
  driverId: string,
  providerRef: string,
  modelId: string,
): ExecutorRuntimeConfiguration | undefined {
  if (driverId === 'pi-cli') {
    const providers = buildModelsJson(config).providers as Record<string, Record<string, unknown>>;
    const entry = providers[providerRef];
    if (!entry) throw new Error('Authorized Pi Provider is missing from runtime configuration');
    const { models, ...provider } = entry;
    const model = (models as Record<string, unknown>[]).find(item => item.id === modelId);
    if (!model) throw new Error('Authorized Pi Model is missing from runtime configuration');
    const { defaultProvider, defaultModel, enabledModels, ...sharedSettings } = buildSettingsJson(config, '');
    // 材质化时 seedProviderConfig 会按任务授权把 defaultProvider/defaultModel/
    // enabledModels 注入执行器 home（vendored fork 的 CLI 拒绝 --provider/--model
    // 客户端标志，模型选择必须落在 settings.json）。期望值必须镜像同一注入，
    // 否则执行配置校验永远失败。
    const settings = providerRef && modelId
      ? {
          ...sharedSettings,
          defaultProvider: providerRef,
          defaultModel: modelId,
          enabledModels: [`${providerRef}/${modelId}`],
        }
      : sharedSettings;
    return { provider, model, settings };
  }

  return undefined;
}
