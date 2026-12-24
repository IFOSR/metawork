import { DEFAULT_AGENT_ROLES } from '../configuration/default-agent-roles.js';
import type { SkillPackageResolver } from '../configuration/skill-package.js';
import { prepareStandardAgentConfiguration } from '../configuration/standard-agent-configuration.js';
import { prepareVerifiedModelCapabilities } from '../configuration/model-capability-catalog.js';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  chmod,
  copyFile,
  cp,
  lstat,
  mkdir,
  readlink,
  rename,
  rm,
  symlink,
} from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { LOCAL_DEFAULT_ACCOUNT_ID } from '../account/account-id.js';
import { resolveAccountPaths } from '../account/account-paths.js';
import { createDirectorySymlink, createFilePointer } from '../utils/directory-pointer.js';
import { ConfigurationCompiler } from '../configuration/configuration-compiler.js';
import { createProductionConfigurationProbe } from '../configuration/production-configuration-probe.js';
import { ConfigurationService } from '../configuration/configuration-service.js';
import { FileConfigurationRepository } from '../configuration/file-configuration-repository.js';
import { assertSecretReference, type SecretStore } from '../configuration/secret-store.js';
import type { AnyFusionConfigurationV2 } from '../configuration/types.js';
import { initializeDatabaseSchema } from '../storage/schema.js';
import type { AnyFusionPaths } from './paths.js';
import { resolveReleasePaths } from './paths.js';
import {
  assertLauncherAvailable,
  installNativeLauncher,
  removeManagedLauncher,
} from './native-launcher.js';
import { writeBuildSourceMetadata, buildSourceMetadataPath } from './build-source.js';
import { writeReleaseIdentity } from './release-identity.js';
import { createConfigurationRevisionId } from '../configuration/revision-id.js';

const RELEASE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

export interface SourceNativeInstallInput {
  releaseId: string;
  sourceRoot: string;
  /** Vendored Planner tree; absent since ADR-0055 D6. */
  plannerRoot?: string;
  /**
   * Memory engine tree (TDAI MemoryCore). Releases ship it with the runtime, so
   * the settings switch works without a separate download. Omitted only for
   * source installs that cannot provide the engine tree.
   */
  memoryRoot?: string;
  executorPreset?: 'desktop-pi';
  /**
   * 默认配置模板（镜像内随发布产物分发）。
   *
   * 有模板时以它作配置骨架：角色职责语义、技能绑定、模型组合都按模板来。
   * install 收集的 provider 仍写入（作为额外可用的 provider），但不覆盖模板
   * 里角色已绑定的模型 —— 模板的绑定是刻意固化的。
   */
  template?: AnyFusionConfigurationV2;
  provider?: {
    baseUrl: string;
    apiKey: string;
    modelId: string;
    region: string;
    secretReference: string;
    displayName?: string;
    systemManaged?: boolean;
  };
}

export interface SourceNativeInstallResult {
  releaseId: string;
  configurationRevision: string;
}

export class SourceNativeInstaller {
  constructor(private readonly dependencies: {
    paths: AnyFusionPaths;
    secretStore: SecretStore;
    detectCommand(command: string): Promise<boolean>;
    /** 技能包解析器：首启修订要钉住技能目录。 */
    skillPackages?: SkillPackageResolver;
    /** Desktop terminal integration is explicit; never replace a user's CLI on first launch. */
    installLaunchers?: boolean;
  }) {}

  async install(input: SourceNativeInstallInput): Promise<SourceNativeInstallResult> {
    assertReleaseId(input.releaseId);
    const secretReference = input.provider?.secretReference;
    if (secretReference) assertSecretReference(secretReference);
    const paths = this.dependencies.paths;
    const launcherPaths = this.dependencies.installLaunchers === false ? [] : [
      paths.launcher,
      paths.anyFusionLauncher,
      paths.metaclawLauncher,
    ];
    const accountPaths = resolveAccountPaths(LOCAL_DEFAULT_ACCOUNT_ID, paths.root);
    const release = resolveReleasePaths(paths.root, input.releaseId);
    const configurationRevision = createConfigurationRevisionId('install', input.releaseId);
    const databaseRevision = join(
      accountPaths.databaseRevisions,
      `${input.releaseId}-${configurationRevision}.db`,
    );
    const repository = new FileConfigurationRepository(accountPaths.config);
    const service = new ConfigurationService({
      repository,
      createRevisionId: () => configurationRevision,
      // 技能目录随修订钉住：首启修订也要带上，否则能力画像里没有技能描述。
      ...(this.dependencies.skillPackages ? { skillPackages: this.dependencies.skillPackages } : {}),
      probe: createProductionConfigurationProbe({
        releaseRoot: release.releaseRoot,
        secretStore: this.dependencies.secretStore,
        detectCommand: this.dependencies.detectCommand,
      }),
    });

    await assertInstallTargetIsClean(
      paths,
      accountPaths,
      release.releaseRoot,
      configurationRevision,
    );
    await Promise.all(launcherPaths.map(path => assertLauncherAvailable(path)));
    const config = buildSourceInstallConfiguration(input);

    const switched: string[] = [];
    const installedLaunchers: string[] = [];
    let secretStored = false;
    let compiledRuntimeRoot: string | null = null;
    try {
      await stageSourceRelease(
        input.sourceRoot,
        input.plannerRoot,
        release.releaseRoot,
        input.releaseId,
        paths.appCurrent,
        input.memoryRoot,
      );
      if (secretReference && input.provider) {
        assertSecretReference(secretReference);
        await this.dependencies.secretStore.put(secretReference, input.provider.apiKey);
        secretStored = true;
      }
      await service.initialize();
      const draft = service.createDraft(config, null);
      const validation = service.validateDraft(draft.revisionId);
      if (!validation.ok) {
        throw new Error(
          `generated installation configuration is invalid: ${validation.issues
            .map(issue => `${issue.path}: ${issue.message}`)
            .join('; ')}`,
        );
      }
      const compiledConfiguration = service.compileDraft(draft.revisionId);
      const probe = await service.probeDraft(draft.revisionId);
      if (!probe.ok) {
        throw new Error(`installation configuration probe failed: ${(probe.issues ?? []).join('; ')}`);
      }

      const compiler = new ConfigurationCompiler(accountPaths.generatedAgentRuntime);
      await mkdir(accountPaths.generatedAgentRuntime, { recursive: true, mode: 0o700 });
      const compiledRuntime = await compiler.compile({
        revisionId: configurationRevision,
        contentHash: compiledConfiguration.contentHash,
        config: validation.config,
      });
      compiledRuntimeRoot = compiledRuntime.rootPath;
      await createFreshDatabase(databaseRevision);

      for (const launcherPath of launcherPaths) {
        await installNativeLauncher(launcherPath, paths.root);
        installedLaunchers.push(launcherPath);
      }
      await replaceRelativeSymlink(
        accountPaths.generatedCurrent,
        relative(dirname(accountPaths.generatedCurrent), compiledRuntime.rootPath),
      );
      switched.push(accountPaths.generatedCurrent);
      await replaceRelativeSymlink(
        accountPaths.database,
        relative(dirname(accountPaths.database), databaseRevision),
      );
      switched.push(accountPaths.database);
      await replaceRelativeSymlink(
        paths.appCurrent,
        relative(dirname(paths.appCurrent), release.releaseRoot),
      );
      switched.push(paths.appCurrent);
      const activated = await service.activateDraft(configurationRevision, null);
      if (!activated.ok) {
        throw new Error('configuration activation conflicted during clean installation');
      }
      await writeBuildSourceMetadata(buildSourceMetadataPath(paths.root), {
        sourceRoot: input.sourceRoot,
        ...(input.plannerRoot ? { plannerRoot: input.plannerRoot } : {}),
      });
    } catch (error) {
      const cleanupErrors: unknown[] = [];
      await collectCleanupError(
        cleanupErrors,
        Promise.all(switched.map(path => rm(path, { force: true }))),
      );
      await collectCleanupError(
        cleanupErrors,
        Promise.all(installedLaunchers.map(path => removeManagedLauncher(path))),
      );
      if (secretStored && secretReference) {
        assertSecretReference(secretReference);
        await collectCleanupError(
          cleanupErrors,
          this.dependencies.secretStore.delete(secretReference),
        );
      }
      for (const path of [
        compiledRuntimeRoot,
        databaseRevision,
        join(accountPaths.configRevisions, configurationRevision),
        release.releaseRoot,
      ]) {
        if (!path) continue;
        await collectCleanupError(cleanupErrors, removeImmutablePath(path));
      }
      if (cleanupErrors.length > 0) {
        throw new AggregateError(
          [error, ...cleanupErrors],
          'clean installation failed and staged-state cleanup was incomplete',
        );
      }
      throw error;
    }

    return { releaseId: input.releaseId, configurationRevision };
  }
}

async function collectCleanupError(
  errors: unknown[],
  cleanup: Promise<unknown>,
): Promise<void> {
  try {
    await cleanup;
  } catch (error) {
    errors.push(error);
  }
}

async function removeImmutablePath(path: string): Promise<void> {
  await makeWritable(path);
  await rm(path, { recursive: true, force: true });
}

/**
 * A rolled-back upgrade leaves its staged release directory behind, so
 * re-running the same release id used to fail with ENOTEMPTY and could never
 * recover. An orphaned directory is replaced; the active release never is.
 */
async function assertReleaseRootReplaceable(
  releaseRoot: string,
  appCurrentPointer: string,
  releaseId: string,
): Promise<void> {
  const existing = await lstat(releaseRoot).then(() => true, () => false);
  if (!existing) return;
  const activeTarget = await readlink(appCurrentPointer).catch(() => null);
  if (
    activeTarget !== null
    && resolve(dirname(appCurrentPointer), activeTarget) === resolve(releaseRoot)
  ) {
    throw new Error(
      `release ${releaseId} is the active release; install a different release id`,
    );
  }
  await removeImmutablePath(releaseRoot);
}

/** Pure initial configuration, shared by installation and onboarding acceptance. */
export function buildSourceInstallConfiguration(
  input: SourceNativeInstallInput,
): AnyFusionConfigurationV2 {
  const modelRef = 'default-model';
  // 默认配置模板优先：它带着角色职责语义、技能绑定与模型组合。install 收集的
  // provider 仍写入（用户可在设置页改绑），但不覆盖模板里角色已绑定的模型 ——
  // 模板的绑定是刻意固化的。
  if (input.template) {
    return prepareVerifiedModelCapabilities(prepareStandardAgentConfiguration(
      mergeProviderIntoTemplate(input.template, input.provider, modelRef),
    ));
  }
  const configuration: AnyFusionConfigurationV2 = {
    schemaVersion: 2,
    providers: input.provider ? {
      provider: {
        ...(input.provider.displayName ? { displayName: input.provider.displayName } : {}),
        ...(input.provider.systemManaged ? { systemManaged: true } : {}),
        protocol: 'openai-compatible',
        baseUrl: input.provider.baseUrl,
        apiKeyRef: input.provider.secretReference,
        region: input.provider.region,
        enabled: true,
      },
    } : {},
    models: input.provider ? {
      [modelRef]: {
        providerRef: 'provider',
        modelId: input.provider.modelId,
        ...(input.provider.systemManaged ? { systemManaged: true } : {}),
        capabilities: ['coding', 'long-context', 'planning', 'structured-output', 'tools'],
        reasoning: 'high',
        enabled: true,
      },
    } : {},
    harnesses: {
      'anyfusion-planner': {
        kind: 'planner',
        transport: 'local-process',
        commandRef: 'release:pi',
        args: [],
        driverId: 'anyfusion-planner-host-v2',
        supportsProbe: true,
        supportsAbort: true,
        supportsContinuation: true,
        enabled: true,
      },
      'pi-engineering-cli': {
        kind: 'executor',
        transport: 'local-cli',
        command: 'pi',
        args: [],
        driverId: 'pi-cli',
        supportsProbe: true,
        supportsAbort: true,
        supportsContinuation: true,
        enabled: true,
      },
      'pi-cli': {
        kind: 'executor',
        transport: 'local-cli',
        command: 'pi',
        args: [],
        driverId: 'pi-cli',
        supportsProbe: true,
        supportsAbort: true,
        supportsContinuation: true,
        enabled: true,
      },
    },
    agentClasses: {
      planner: {
        ...DEFAULT_AGENT_ROLES.planner,
        kind: 'planner',
        harnessRef: 'anyfusion-planner',
        modelPolicy: { mode: 'fixed', modelRef },
        routingCapabilities: [],
        primaryUseCases: [],
        avoidUseCases: [],
        plannerAffordances: [],
        skills: ['metaclaw-planner'],
        mcpServers: ['metaclaw-planner'],
        plugins: [],
        generatedRuntimeRef: 'planner',
        enabled: true,
      },
      'pi-engineering': {
        ...DEFAULT_AGENT_ROLES['pi-engineering'],
        kind: 'executor',
        harnessRef: 'pi-engineering-cli',
        modelPolicy: { mode: 'fixed', modelRef },
        permissionProfileRef: 'workspace-engineering',
        routingCapabilities: ['workspace-engineering', 'document-processing'],
        primaryUseCases: ['repository implementation', 'tests', 'engineering documentation', 'image generation', 'image editing'],
        avoidUseCases: ['current public-web research requiring source-backed delivery'],
        plannerAffordances: ['workspace-read-write', 'workspace-command-validation'],
        skills: [],
        mcpServers: [],
        plugins: [],
        generatedRuntimeRef: 'pi-engineering',
        enabled: true,
      },
      'pi-research': {
        ...DEFAULT_AGENT_ROLES['pi-research'],
        kind: 'executor',
        harnessRef: 'pi-cli',
        modelPolicy: { mode: 'fixed', modelRef },
        permissionProfileRef: 'public-web-research',
        routingCapabilities: ['current-web-research'],
        primaryUseCases: ['current public-web research', 'source verification'],
        avoidUseCases: ['repository modification and engineering verification'],
        plannerAffordances: ['public-web-search', 'public-web-fetch', 'source-citation'],
        skills: [],
        mcpServers: [],
        plugins: [],
        generatedRuntimeRef: 'pi-research',
        enabled: true,
      },
    },
    permissionProfiles: {
      'workspace-engineering': {
        profileId: 'workspace-engineering',
        version: 1,
        parameters: { maxAdditionalReadPartitions: 8 },
      },
      'public-web-research': {
        profileId: 'public-web-research',
        version: 1,
        parameters: {},
      },
    },
    runtimePolicy: {},
    gateway: {},
  };
  if (!input.provider) {
    // Editable presets are inert until the user selects real models in Settings.
    for (const agent of Object.values(configuration.agentClasses)) agent.enabled = false;
  }
  return prepareVerifiedModelCapabilities(prepareStandardAgentConfiguration(configuration));
}

/**
 * 模板骨架 + install 收集的 provider。
 *
 * 部署方提供的 provider **取代**模板自带的 provider 集合：模板里的 provider
 * 指向开发机专属端点（智谱公网 + 内网 Qwen/JEV），在部署环境未必可达，而它们
 * 的凭据只是占位值。若继续用它们，实例会一直 401。
 *
 * 取代的只是「用哪个模型」；模板真正的资产 —— 角色职责语义、技能绑定、
 * 适用/交接场景、偏好链、harness 与权限档 —— 原样保留。
 *
 * 没有收集到 provider 时模板原样使用：模型绑定按模板固化，凭据由占位自愈补齐。
 */
function mergeProviderIntoTemplate(
  template: AnyFusionConfigurationV2,
  provider: SourceNativeInstallInput['provider'],
  modelRef: string,
): AnyFusionConfigurationV2 {
  if (!provider) return template;
  const agentClasses = Object.fromEntries(
    Object.entries(template.agentClasses).map(([ref, agent]) => [
      ref,
      { ...agent, modelPolicy: { mode: 'fixed' as const, modelRef } },
    ]),
  );
  return {
    ...template,
    agentClasses,
    providers: {
      provider: {
        ...(provider.displayName ? { displayName: provider.displayName } : {}),
        ...(provider.systemManaged ? { systemManaged: true } : {}),
        protocol: 'openai-compatible',
        baseUrl: provider.baseUrl,
        apiKeyRef: provider.secretReference,
        region: provider.region,
        enabled: true,
      },
    },
    models: {
      [modelRef]: {
        providerRef: 'provider',
        modelId: provider.modelId,
        ...(provider.systemManaged ? { systemManaged: true } : {}),
        capabilities: ['coding', 'long-context', 'planning', 'structured-output', 'tools'],
        reasoning: 'high',
        enabled: true,
      },
    },
  } as AnyFusionConfigurationV2;
}

export async function stageSourceRelease(
  sourceRoot: string,
  plannerRoot: string | undefined,
  releaseRoot: string,
  releaseId: string,
  appCurrentPointer: string,
  memoryRoot?: string,
): Promise<void> {
  await assertReleaseRootReplaceable(releaseRoot, appCurrentPointer, releaseId);
  if (memoryRoot) assertMemoryEngineRoot(memoryRoot);
  const stageRoot = `${releaseRoot}.stage-${randomUUID()}`;
  await mkdir(stageRoot, { recursive: true, mode: 0o700 });
  try {
    await Promise.all([
      cp(join(sourceRoot, 'dist'), join(stageRoot, 'dist'), { recursive: true }),
      cp(join(sourceRoot, 'web', 'dist'), join(stageRoot, 'web', 'dist'), { recursive: true }),
      cp(join(sourceRoot, 'node_modules'), join(stageRoot, 'node_modules'), { recursive: true }),
      copyFile(join(sourceRoot, 'package.json'), join(stageRoot, 'package.json')),
      // The vendored Planner tree is gone (ADR-0055 D6); only stage it when a
      // caller still supplies one, so a bisect install can carry it.
      ...(plannerRoot
        ? [cp(plannerRoot, join(stageRoot, 'planner'), {
          recursive: true,
          filter: source => basename(source) !== '.git',
        })]
        : []),
      writeReleaseIdentity(stageRoot, releaseId),
      ...(memoryRoot
        ? [cp(memoryRoot, join(stageRoot, 'memory', 'tdai'), {
          recursive: true,
          filter: source => basename(source) !== '.git',
        })]
        : []),
    ]);
    const desktopTools = join(sourceRoot, 'desktop-tools');
    if (await lstat(desktopTools).then(entry => entry.isDirectory(), () => false)) {
      await cp(desktopTools, join(stageRoot, 'desktop-tools'), { recursive: true });
    }
    await mkdir(dirname(releaseRoot), { recursive: true, mode: 0o700 });
    await rename(stageRoot, releaseRoot);
    await makeImmutable(releaseRoot);
  } catch (error) {
    await makeWritable(stageRoot);
    await rm(stageRoot, { recursive: true, force: true });
    throw error;
  }
}

/**
 * The engine is staged into `<release>/memory/tdai`, so the caller must hand over
 * the engine directory itself. A parent directory silently produced
 * `memory/tdai/tdai`, which no runtime path resolves.
 */
function assertMemoryEngineRoot(memoryRoot: string): void {
  if (basename(memoryRoot) !== 'tdai') {
    throw new Error(
      `memory engine root must be the engine directory named "tdai" (got ${basename(memoryRoot)}): ${memoryRoot}`,
    );
  }
  if (!existsSync(join(memoryRoot, 'package.json'))) {
    throw new Error(`memory engine root is missing package.json: ${memoryRoot}`);
  }
}

async function createFreshDatabase(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const db = new Database(path);
  try {
    db.pragma('foreign_keys = ON');
    initializeDatabaseSchema(db);
    const integrity = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
    if (integrity.length !== 1 || integrity[0]?.integrity_check !== 'ok') {
      throw new Error('fresh database integrity check failed');
    }
  } finally {
    db.close();
  }
  await chmod(path, 0o600);
}

async function replaceRelativeSymlink(path: string, target: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.next-${randomUUID()}`;
  // Directory pointers become junctions on Windows (creatable without
  // privilege); the `database` file pointer keeps plain symlink semantics.
  const targetInfo = await lstat(resolve(dirname(path), target)).catch(() => null);
  if (targetInfo?.isDirectory()) await createDirectorySymlink(target, temporary);
  else await symlink(target, temporary);
  await rename(temporary, path);
}

async function assertInstallTargetIsClean(
  paths: AnyFusionPaths,
  accountPaths: ReturnType<typeof resolveAccountPaths>,
  releaseRoot: string,
  configurationRevision: string,
): Promise<void> {
  for (const path of [
    paths.appCurrent,
    accountPaths.generatedCurrent,
    accountPaths.database,
    releaseRoot,
    join(accountPaths.configRevisions, configurationRevision),
  ]) {
    if (await lstat(path).then(() => true, () => false)) {
      throw new Error(`clean installation target already exists: ${path}`);
    }
  }
}

async function makeImmutable(path: string): Promise<void> {
  // Python writes __pycache__ inside dist/pi-pdf at runtime; keep that subtree
  // writable (its integrity is hash-verified by the signed release manifest).
  if (basename(path) === 'pi-pdf' && basename(dirname(path)) === 'dist') return;
  const info = await lstat(path);
  if (info.isDirectory()) {
    const { readdir } = await import('node:fs/promises');
    for (const child of await readdir(path)) {
      await makeImmutable(join(path, child));
    }
    await chmod(path, 0o555);
  } else if (!info.isSymbolicLink()) {
    await chmod(path, (info.mode & 0o111) | 0o444);
  }
}

async function makeWritable(path: string): Promise<void> {
  const info = await lstat(path).catch(() => null);
  if (!info) return;
  if (info.isDirectory()) {
    await chmod(path, 0o700);
    const { readdir } = await import('node:fs/promises');
    for (const child of await readdir(path)) {
      await makeWritable(join(path, child));
    }
  } else if (!info.isSymbolicLink()) {
    await chmod(path, 0o600);
  }
}

function assertReleaseId(releaseId: string): void {
  if (!RELEASE_ID.test(releaseId)) throw new Error(`invalid release ID: ${releaseId}`);
}
