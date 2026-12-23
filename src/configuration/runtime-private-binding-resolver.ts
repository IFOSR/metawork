import { executorRuntimeConfiguration } from './agent-runtime-renderer.js';
import {
  authorizedExecutorBindingFingerprint,
  type AuthorizedExecutorBinding,
  type RevisionedAgentBinding,
} from '../core/authorized-executor-binding.js';
import {
  assertSecretReference,
  type SecretStore,
} from './secret-store.js';
import {
  skillCredentialSecretReference,
  type SkillPackage,
  type SkillPackageResolver,
} from './skill-package.js';
import type {
  AgentClassDefinition,
  RuntimeConfigurationView,
  RuntimePrivateConfigurationBinding,
} from './types.js';

export interface RuntimePrivateBindingResolverInput {
  configuration: RuntimeConfigurationView;
  authorizedBinding: AuthorizedExecutorBinding;
  secretStore: SecretStore;
  /**
   * Skill 包解析器。缺省时不做 Skill 凭据注入 —— 没有 Skill 就没有
   * 需要注入的环境变量，Executor 照常运行。
   */
  skillPackages?: SkillPackageResolver;
  /**
   * Skill 凭据的 secret store。缺省时复用 `secretStore`。
   *
   * Skill 凭据属于**账户级**语义（共享实例下不同成员互不串用），而
   * Provider 凭据是机器级。两者分开传入，避免 Skill 凭据落到 Provider
   * 命名空间或反过来。
   */
  skillSecretStore?: SecretStore;
}

export interface PlannerRuntimeEnvironmentResolverInput {
  configuration: RuntimeConfigurationView;
  plannerBinding: RevisionedAgentBinding;
  secretStore: SecretStore;
}

export async function resolveRuntimePrivateConfigurationBinding(
  input: RuntimePrivateBindingResolverInput,
): Promise<RuntimePrivateConfigurationBinding> {
  const { configuration, authorizedBinding, secretStore } = input;
  requireRevision(configuration, authorizedBinding);

  const agentClass = configuration.agentClasses[authorizedBinding.agentClassRef];
  if (!agentClass || !agentClass.enabled || agentClass.kind !== 'executor') {
    throw new Error(
      `Executor AgentClass is not enabled: ${authorizedBinding.agentClassRef}`,
    );
  }
  if (agentClass.harnessRef !== authorizedBinding.harnessRef) {
    throw new Error(
      `Harness binding mismatch for AgentClass ${authorizedBinding.agentClassRef}: `
      + `expected ${agentClass.harnessRef}, received ${authorizedBinding.harnessRef}`,
    );
  }

  const harness = configuration.harnesses[authorizedBinding.harnessRef];
  if (!harness || !harness.enabled || harness.kind !== 'executor') {
    throw new Error(
      `Executor Harness is not enabled: ${authorizedBinding.harnessRef}`,
    );
  }

  const model = configuration.models[authorizedBinding.modelRef];
  if (!model || !model.enabled || !modelPolicyAllows(agentClass, authorizedBinding.modelRef)) {
    throw new Error(
      `Model binding is not enabled: ${authorizedBinding.modelRef}`,
    );
  }
  if (model.providerRef !== authorizedBinding.providerRef) {
    throw new Error(
      `Provider binding mismatch for Model ${authorizedBinding.modelRef}: `
      + `expected ${model.providerRef}, received ${authorizedBinding.providerRef}`,
    );
  }

  if (agentClass.permissionProfileRef !== authorizedBinding.permissionProfileRef) {
    throw new Error(
      `Permission Profile binding mismatch for AgentClass `
      + `${authorizedBinding.agentClassRef}: expected `
      + `${agentClass.permissionProfileRef ?? 'none'}, received `
      + authorizedBinding.permissionProfileRef,
    );
  }
  if (!configuration.permissionProfiles[authorizedBinding.permissionProfileRef]) {
    throw new Error(
      `Permission Profile is not enabled: ${authorizedBinding.permissionProfileRef}`,
    );
  }



  const skillPackageList = await resolveSkillPackagesForAgentClass({
    agentClass,
    skillPackages: input.skillPackages,
  });
  const environment = Object.freeze({
    ...await resolveProviderEnvironment({
      configuration,
      providerRef: authorizedBinding.providerRef,
      modelId: model.modelId,
      secretStore,
    }),
    ...await resolveDeepSeekSearchEnvironment({ configuration, secretStore }),
    ...await resolveSkillCredentialEnvironment({
      agentClass,
      packages: skillPackageList,
      secretStore: input.skillSecretStore ?? secretStore,
    }),
  });
  return Object.freeze({
    revisionId: configuration.revisionId,
    bindingFingerprint: authorizedExecutorBindingFingerprint(authorizedBinding),
    environment,
    skillPackages: skillPackageList.map(pkg => Object.freeze({
      name: pkg.name,
      description: pkg.description,
      rootPath: pkg.rootPath,
    })),
    manifest: Object.freeze({
      driverId: harness.driverId,
      protocol: configuration.providers[authorizedBinding.providerRef]!.protocol,
      baseUrl: configuration.providers[authorizedBinding.providerRef]!.baseUrl,
      modelId: model.modelId,
      permissionProfileRef: authorizedBinding.permissionProfileRef,
      runtimeConfiguration: executorRuntimeConfiguration(
        configuration, harness.driverId, authorizedBinding.providerRef, model.modelId,
      ),
    }),
  });
}

export async function resolvePlannerRuntimeEnvironment(
  input: PlannerRuntimeEnvironmentResolverInput,
): Promise<Readonly<Record<string, string>>> {
  const { configuration, plannerBinding, secretStore } = input;
  requireRevision(configuration, plannerBinding);
  const agentClass = configuration.agentClasses[plannerBinding.agentClassRef];
  if (!agentClass || !agentClass.enabled || agentClass.kind !== 'planner') {
    throw new Error(`Planner AgentClass is not enabled: ${plannerBinding.agentClassRef}`);
  }
  if (agentClass.harnessRef !== plannerBinding.harnessRef) {
    throw new Error(
      `Harness binding mismatch for Planner AgentClass ${plannerBinding.agentClassRef}: `
      + `expected ${agentClass.harnessRef}, received ${plannerBinding.harnessRef}`,
    );
  }
  const harness = configuration.harnesses[plannerBinding.harnessRef];
  if (!harness || !harness.enabled || harness.kind !== 'planner') {
    throw new Error(`Planner Harness is not enabled: ${plannerBinding.harnessRef}`);
  }
  const model = configuration.models[plannerBinding.modelRef];
  if (!model || !model.enabled || !modelPolicyAllows(agentClass, plannerBinding.modelRef)) {
    throw new Error(`Planner Model binding is not enabled: ${plannerBinding.modelRef}`);
  }
  if (model.providerRef !== plannerBinding.providerRef) {
    throw new Error(
      `Provider binding mismatch for Planner Model ${plannerBinding.modelRef}: `
      + `expected ${model.providerRef}, received ${plannerBinding.providerRef}`,
    );
  }
  if (plannerBinding.permissionProfileRef !== null) {
    throw new Error('Planner binding must not include an Executor Permission Profile');
  }
  return resolveProviderEnvironment({
    configuration,
    providerRef: plannerBinding.providerRef,
    modelId: model.modelId,
    secretStore,
  });
}

function requireRevision(
  configuration: RuntimeConfigurationView,
  binding: RevisionedAgentBinding,
): void {
  if (configuration.revisionId !== binding.configurationRevision) {
    throw new Error(
      `Configuration revision mismatch: expected ${configuration.revisionId}, `
      + `received ${binding.configurationRevision}`,
    );
  }
}

function modelPolicyAllows(
  agentClass: AgentClassDefinition,
  modelRef: string,
): boolean {
  return agentClass.modelPolicy.mode === 'fixed'
    ? agentClass.modelPolicy.modelRef === modelRef
    : agentClass.modelPolicy.allowedModelRefs.includes(modelRef);
}

/**
 * The web tools reuse the configured DeepSeek credential: there is no separate
 * search key. A missing, invalid or unresolvable DeepSeek credential is not a
 * binding error — the Executor falls back to its Bing backend instead.
 */
async function resolveDeepSeekSearchEnvironment(input: {
  configuration: RuntimeConfigurationView;
  secretStore: SecretStore;
}): Promise<Readonly<Record<string, string>>> {
  const entry = Object.entries(input.configuration.providers)
    .filter(([, provider]) => provider.enabled)
    .sort(([left], [right]) => left.localeCompare(right))
    .find(([ref, provider]) => isDeepSeekProvider(ref, provider.baseUrl));
  if (!entry) return {};
  const [, provider] = entry;
  try {
    assertSecretReference(provider.apiKeyRef);
    const apiKey = (await input.secretStore.get(provider.apiKeyRef)).trim();
    if (!apiKey) return {};
    return Object.freeze({
      DEEPSEEK_API_KEY: apiKey,
      DEEPSEEK_SEARCH_BASE_URL: deepSeekSearchBaseUrl(provider.baseUrl),
    });
  } catch {
    return {};
  }
}

function isDeepSeekProvider(providerRef: string, baseUrl: string): boolean {
  if (providerRef.toLocaleLowerCase() === 'deepseek') return true;
  try {
    return new URL(baseUrl).hostname === 'api.deepseek.com';
  } catch {
    return false;
  }
}

/**
 * 解析该 AgentClass 携带的 Skill 包。
 *
 * 只处理 executor 类角色：Manager 用的 AnyFusion fork 禁用了 Skill
 * （`noSkills=true`），给 planner 角色挂 Skill 只会造成误导。
 */
async function resolveSkillPackagesForAgentClass(input: {
  agentClass: AgentClassDefinition;
  skillPackages?: SkillPackageResolver;
}): Promise<SkillPackage[]> {
  if (input.agentClass.kind !== 'executor') return [];
  const skillNames = input.agentClass.skills;
  if (skillNames.length === 0) return [];
  if (!input.skillPackages) return [];
  try {
    return await input.skillPackages.resolveSkillPackages(skillNames);
  } catch {
    return [];
  }
}

/**
 * 解析该 AgentClass 携带的 Skill 所声明的凭据，注入 Executor 环境变量。
 *
 * 规则：
 * - 逻辑凭据名按规则化映射落到账户级 `internal/<name>` 槽位；Skill 包
 *   没有指定目标槽位的能力。
 * - 声明了字面 `value` 的变量先用字面值；用户在设置页保存的 secret
 *   覆盖字面值（设置页是权威来源）。
 * - 凭据缺失不是绑定错误：变量不注入，Skill 脚本自行报告未配置。这与
 *   DeepSeek 搜索凭据的处理一致 —— 不因为一个可选凭据缺失就让整个
 *   Attempt 失败。
 */
async function resolveSkillCredentialEnvironment(input: {
  agentClass: AgentClassDefinition;
  packages: readonly SkillPackage[];
  secretStore: SecretStore;
}): Promise<Readonly<Record<string, string>>> {
  if (input.packages.length === 0) return {};

  const environment: Record<string, string> = {};
  for (const pkg of input.packages) {
    for (const declaration of pkg.credentials) {
      if (declaration.value !== undefined) {
        environment[declaration.envVar] = declaration.value;
      }
      if (!declaration.credential) continue;
      try {
        const reference = skillCredentialSecretReference(declaration.credential);
        const value = (await input.secretStore.get(reference)).trim();
        if (value) {
          environment[declaration.envVar] = value;
        }
      } catch {
        // 凭据未配置或不可读：保留字面默认值；没有默认值则不注入该变量。
      }
    }
  }
  return Object.freeze(environment);
}

/** Search/Fetch live beside `/v1` on the provider endpoint. */
function deepSeekSearchBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/u, '').replace(/\/v1$/u, '');
  return trimmed || 'https://api.deepseek.com';
}

async function resolveProviderEnvironment(input: {
  configuration: RuntimeConfigurationView;
  providerRef: string;
  modelId: string;
  secretStore: SecretStore;
}): Promise<Readonly<Record<string, string>>> {
  const provider = input.configuration.providers[input.providerRef];
  if (!provider || !provider.enabled) {
    throw new Error(`Provider is not enabled: ${input.providerRef}`);
  }
  if (!['openai-compatible', 'openai-responses', 'anthropic'].includes(provider.protocol)) {
    throw new Error(`Provider protocol is not supported: ${input.providerRef}`);
  }
  if (!provider.baseUrl.trim()) {
    throw new Error(`Provider base URL is empty: ${input.providerRef}`);
  }

  assertSecretReference(provider.apiKeyRef);
  let apiKey: string;
  try {
    apiKey = await input.secretStore.get(provider.apiKeyRef);
  } catch {
    throw new Error(`Provider credential could not be resolved: ${input.providerRef}`);
  }
  if (!apiKey.trim()) {
    throw new Error(`Provider credential is empty: ${input.providerRef}`);
  }

  const providerKeySuffix = input.providerRef.toUpperCase().replace(/[^A-Z0-9_]/g, '_');
  const protocolKey = provider.protocol === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY';
  const providerKeyVariable = `${protocolKey}__${providerKeySuffix}`;
  return Object.freeze({
    OPENAI_BASE_URL: provider.baseUrl,
    OPENAI_API_KEY: apiKey,
    ANTHROPIC_API_KEY: apiKey,
    [providerKeyVariable]: apiKey,
    OPENAI_MODEL: input.modelId,
  });
}
