import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { commandExistsOnPath } from './configuration/production-configuration-probe.js';
import { createProductionSecretStore } from './configuration/production-secret-store.js';
import { resolveMetaWorkPaths } from './installation/paths.js';
import {
  PRODUCT_ENVIRONMENT,
  resolveProductEnvironment,
} from './installation/product-environment.js';
import { InstallerCore } from './installation/installer-core.js';
import { AccountLayoutMigrator } from './installation/account-layout-migrator.js';
import { SourceNativeInstaller } from './installation/source-native-installer.js';
import {
  defaultConfigurationTemplateRoot,
  loadDefaultConfigurationTemplate,
} from './configuration/default-template.js';
import { createAccountSkillResolver } from './configuration/skill-registry.js';
import { ensureBootstrapProviderCredentials } from './configuration/container-bootstrap.js';
import { resolveAccountPaths } from './account/account-paths.js';
import { LOCAL_DEFAULT_ACCOUNT_ID } from './account/account-id.js';
import { SourceNativeUpdater } from './installation/source-native-updater.js';
import {
  ProductRootMigrator,
  type ProductRootMigration,
} from './installation/product-root-migrator.js';
import { isInstanceRunning } from './management/lock.js';
import { ServerUpdateCoordinator } from './session/server-update-coordinator.js';
import {
  collectProviderInput,
  createTerminalProviderPrompt,
  type ProviderProbe,
  type WizardProviderDefaults,
  type WizardProviderInput,
} from './installation/configuration-wizard.js';

export type NativeInstallCommand = 'install' | 'update' | 'rollback';

export interface NativeInstallArgs {
  command: NativeInstallCommand;
  releaseId: string;
  sourceRoot?: string;
  plannerRoot?: string;
  /** Memory engine tree shipped with the release. */
  memoryRoot?: string;
}

export function parseNativeInstallArgs(argv: string[]): NativeInstallArgs {
  const [command, releaseId, ...options] = argv;
  if (command !== 'install' && command !== 'update' && command !== 'rollback') {
    throw new Error('usage: metawork-install <install|update|rollback> <release-id>');
  }
  if (!releaseId?.trim()) throw new Error('release ID is required');
  const parsed: NativeInstallArgs = { command, releaseId };
  for (let index = 0; index < options.length; index += 1) {
    const option = options[index];
    const value = options[index + 1];
    if (option === '--source-root' || option === '--planner-root' || option === '--memory-root') {
      if (!value || value.startsWith('--')) {
        throw new Error(`${option} requires a value`);
      }
      if (option === '--source-root') parsed.sourceRoot = value;
      else if (option === '--planner-root') parsed.plannerRoot = value;
      else parsed.memoryRoot = value;
      index += 1;
      continue;
    }
    throw new Error(`unknown installer option: ${option}`);
  }
  if (
    (command === 'install' || command === 'update')
    && !parsed.sourceRoot
  ) {
    throw new Error(`${command} requires --source-root`);
  }
  return parsed;
}

export async function runNativeInstallCli(
  argv: string[],
  dependencies: {
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    detectCommand?: (command: string) => Promise<boolean>;
    isServerRunning?: () => Promise<boolean>;
    write?: (line: string) => void;
    isInteractive?: () => boolean;
    collectProviderConfiguration?: (
      defaults: WizardProviderDefaults,
    ) => Promise<WizardProviderInput>;
    probeProvider?: ProviderProbe;
  } = {},
): Promise<number> {
  const args = parseNativeInstallArgs(argv);
  const env = dependencies.env ?? process.env;
  const productEnvironment = resolveInstallerEnvironment(env);
  const rootMigration = await prepareProductRootMigration(
    args.command,
    env,
    productEnvironment.installRoot,
  );
  const paths = rootMigration?.paths
    ?? resolveMetaWorkPaths(env.HOME, productEnvironment.installRoot);
  const secretStore = createProductionSecretStore({
    credentialsFile: paths.credentials,
  });
  const detectCommand = dependencies.detectCommand
    ?? (command => commandExistsOnPath(command, env.PATH ?? ''));
  const isServerRunning = dependencies.isServerRunning
    ?? (() => isInstanceRunning(join(paths.data, 'runtime.lock')));
  const write = dependencies.write ?? (line => process.stdout.write(`${line}\n`));
  const isInteractive = dependencies.isInteractive
    ?? (() => process.stdin.isTTY === true && process.stdout.isTTY === true);
  const collectProviderConfiguration = dependencies.collectProviderConfiguration
    ?? (async defaults => {
      const prompt = createTerminalProviderPrompt({});
      try {
        return await collectProviderInput(prompt, {
          defaults,
          probe: dependencies.probeProvider ?? probeOpenAiCompatibleProvider,
        });
      } finally {
        prompt.close();
      }
    });

  if (args.command === 'install') {
    const secretScheme = 'file-secret';
    // 镜像内随发布产物分发的默认配置模板。缺失或坏了都不阻断安装：模板只是
    // 首启配置的一个来源，不是安装的前提。
    const loadedTemplate = await loadDefaultConfigurationTemplate(
      defaultConfigurationTemplateRoot(args.sourceRoot!),
    ).catch(() => null);
    const template = loadedTemplate?.config;
    if (loadedTemplate) {
      write(`using default configuration template v${loadedTemplate.meta.version}`);
      // 模板里的 provider 可能还没有凭据（机器级凭据库没配这台机器的 key）。
      // 写明确占位值：调用会得到供应商 401，用户在设置页替换即可。绝不覆盖
      // 已存在的非空凭据。
      const healed = await ensureBootstrapProviderCredentials({
        config: template!,
        secretStore,
      });
      if (healed.length > 0) write(`placeholder credentials written for: ${healed.join(', ')}`);
    }
    const provider = await resolveInstallProvider(
      productEnvironment,
      { isInteractive, collectProviderConfiguration },
    );
    const result = await runOfflineNativeTransaction({
      command: args.command,
      releaseId: args.releaseId,
      paths,
      isServerRunning,
      operation: () => new SourceNativeInstaller({
        paths,
        secretStore,
        detectCommand,
        // 技能包解析器：首启修订要钉住技能目录（描述即 Planner 的路由依据）。
        skillPackages: createAccountSkillResolver({
          configRoot: resolveAccountPaths(LOCAL_DEFAULT_ACCOUNT_ID, paths.root).config,
          builtinRoots: [join(args.sourceRoot!, 'dist', 'skills'), join(args.sourceRoot!, 'integrations')],
        }),
      }).install({
        releaseId: args.releaseId,
        sourceRoot: args.sourceRoot!,
        ...(args.plannerRoot ? { plannerRoot: args.plannerRoot } : {}),
        executorPreset: 'desktop-pi',
        ...(args.memoryRoot ? { memoryRoot: args.memoryRoot } : {}),
        // 默认配置模板（镜像内随发布产物分发）：有它就以它作配置骨架 ——
        // 角色职责语义、技能绑定、模型组合都按模板来；没有则维持既有预设。
        ...(template ? { template } : {}),
        ...(provider ? { provider: {
          baseUrl: provider.baseUrl,
          apiKey: provider.apiKey,
          modelId: provider.modelId,
          region: provider.region,
          secretReference:
            `${secretScheme}:anyfusion/providers/provider`,
        } } : {}),
      }),
    });
    write(`installed ${result.releaseId} with configuration ${result.configurationRevision}`);
    write('next: export PATH="$HOME/.local/bin:$PATH" && metawork --help');
    return 0;
  }

  const updater = new SourceNativeUpdater({
    paths,
    secretStore,
    detectCommand,
    isServerRunning,
  });
  if (args.command === 'update') {
    try {
      const result = await runOfflineNativeTransaction({
        command: args.command,
        releaseId: args.releaseId,
        paths,
        isServerRunning,
        operation: () => updater.update({
          releaseId: args.releaseId,
          sourceRoot: args.sourceRoot!,
          ...(args.plannerRoot ? { plannerRoot: args.plannerRoot } : {}),
          ...(args.memoryRoot ? { memoryRoot: args.memoryRoot } : {}),
        }),
      });
      await rootMigration?.commit();
      write(`updated to ${args.releaseId} (${result.upgradeId})`);
      return 0;
    } catch (error) {
      await rootMigration?.rollback();
      throw error;
    }
  }
  try {
    const result = await runOfflineNativeTransaction({
      command: args.command,
      releaseId: args.releaseId,
      paths,
      isServerRunning,
      operation: () => updater.rollback(args.releaseId),
    });
    await rootMigration?.commit();
    write(`rolled back to ${args.releaseId} (${result.upgradeId})`);
    return 0;
  } catch (error) {
    await rootMigration?.rollback();
    throw error;
  }
}

interface InstallerProviderBinding {
  baseUrl: string;
  apiKey: string;
  modelId: string;
  region: string;
}

async function resolveInstallProvider(
  productEnvironment: ReturnType<typeof resolveInstallerEnvironment>,
  interaction: {
    isInteractive(): boolean;
    collectProviderConfiguration(defaults: WizardProviderDefaults): Promise<WizardProviderInput>;
  },
): Promise<InstallerProviderBinding | undefined> {
  let { providerKey: apiKey, providerUrl: baseUrl, providerModel: modelId } = productEnvironment;
  // A clean install starts in the login/settings shell without any model credentials.
  if (!apiKey && !baseUrl) return undefined;
  if (!apiKey || !baseUrl) {
    if (!interaction.isInteractive()) {
      throw new Error(
        'provider configuration is required: set METAWORK_PROVIDER_KEY and METAWORK_PROVIDER_URL'
        + ' for non-interactive installs, or run in a terminal to use the setup wizard',
      );
    }
    const collected = await interaction.collectProviderConfiguration({
      baseUrl,
      modelId,
    });
    apiKey = collected.apiKey;
    baseUrl = collected.baseUrl;
    modelId = collected.modelId;
  }
  return {
    baseUrl: requiredProductEnvironment(baseUrl, PRODUCT_ENVIRONMENT.providerUrl[0]),
    apiKey: requiredProductEnvironment(apiKey, PRODUCT_ENVIRONMENT.providerKey[0]),
    modelId: requiredProductEnvironment(modelId, PRODUCT_ENVIRONMENT.providerModel[0]),
    region: productEnvironment.providerRegion ?? 'international',
  };
}

async function probeOpenAiCompatibleProvider(baseUrl: string, apiKey: string): Promise<
  | { status: 'verified' }
  | { status: 'unverifiable'; detail?: string }
  | { status: 'rejected'; detail?: string }
> {
  const endpoint = `${baseUrl.replace(/\/+$/u, '')}/models`;
  try {
    const response = await fetch(endpoint, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status === 401 || response.status === 403) {
      return { status: 'rejected', detail: `HTTP ${response.status} from GET /models` };
    }
    if (response.ok) return { status: 'verified' };
    return { status: 'unverifiable', detail: `HTTP ${response.status} from GET /models` };
  } catch (error) {
    return {
      status: 'unverifiable',
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

async function prepareProductRootMigration(
  command: NativeInstallCommand,
  env: NodeJS.ProcessEnv,
  installRoot: string | undefined,
): Promise<ProductRootMigration | null> {
  if (command === 'install' || installRoot !== undefined) return null;
  return new ProductRootMigrator({ userHome: env.HOME }).prepare();
}

async function runOfflineNativeTransaction<T>(input: {
  command: NativeInstallCommand;
  releaseId: string;
  paths: ReturnType<typeof resolveMetaWorkPaths>;
  isServerRunning(): Promise<boolean>;
  operation(): Promise<T>;
}): Promise<T> {
  const upgradeId = `${input.command}-${input.releaseId}-${randomUUID()}`;
  let value: T | undefined;
  let operationError: unknown;
  let runningServer = false;
  const installer = new InstallerCore({
    preflight: async () => undefined,
    // SourceNativeUpdater owns the host lock and its lower-level activation
    // journal; this outer core durably audits the production CLI orchestration.
    acquireUpdateLock: async () => true,
    closeTaskAdmission: async () => undefined,
    quiesceDispatch: async () => undefined,
    awaitIdle: async () => true,
    verifyManifest: async () => undefined,
    stageRelease: async () => undefined,
    backupDatabase: async () => undefined,
    migrateDatabase: async () => undefined,
    install: async () => {
      try {
        value = await input.operation();
        // ADR-0031: 安装/升级后把本地状态迁移进 local-default 账户根。
        const migrator = new AccountLayoutMigrator({ paths: input.paths });
        await migrator.migrate();
      } catch (error) {
        operationError = error;
        throw error;
      }
    },
    configure: async () => undefined,
    doctor: async () => undefined,
    activate: async () => undefined,
    startCandidate: async () => undefined,
    healthCheck: async () => undefined,
    reopenAdmission: async () => undefined,
    commitJournal: async () => undefined,
    // Source-native operations perform their own pointer rollback before
    // returning an error, so the outer lifecycle has no second mutation.
    rollback: async () => undefined,
    releaseUpdateLock: async () => undefined,
  }, {
    journalPath: join(input.paths.upgradeJournals, `${upgradeId}.json`),
  });
  const coordinator = new ServerUpdateCoordinator({
    acquireLease: async () => {
      runningServer = await input.isServerRunning();
      return { held: !runningServer, holder: upgradeId };
    },
    closeTaskAdmission: async () => undefined,
    quiesceDispatch: async () => undefined,
    awaitIdle: async () => true,
    stopSurfaces: async () => undefined,
    closeDatabase: async () => undefined,
    startCandidate: async () => {
      const result = await installer.install(input.releaseId, upgradeId, 0);
      if (result.outcome !== 'committed') {
        throw operationError ?? new Error(result.error ?? `installer ${result.outcome}`);
      }
    },
    restartPrevious: async () => undefined,
    openTaskAdmission: async () => undefined,
    releaseLease: async () => undefined,
  });

  const coordinated = await coordinator.runUpdate(0);
  if (coordinated.outcome !== 'committed') {
    if (operationError) throw operationError;
    if (runningServer) {
      throw new Error(
        'running Server cannot be safely coordinated by the offline installer; stop it before retrying',
      );
    }
    throw new Error(`native ${input.command} transaction ${coordinated.outcome}`);
  }
  if (value === undefined) {
    throw new Error(`native ${input.command} transaction returned no result`);
  }
  return value;
}

function resolveInstallerEnvironment(env: NodeJS.ProcessEnv): {
  installRoot: string | undefined;
  providerKey: string | undefined;
  providerUrl: string | undefined;
  providerModel: string | undefined;
  providerRegion: string | undefined;
  secretStore: string | undefined;
} {
  return {
    installRoot: resolveProductEnvironment(env, ...PRODUCT_ENVIRONMENT.installRoot),
    providerKey: resolveProductEnvironment(env, ...PRODUCT_ENVIRONMENT.providerKey),
    providerUrl: resolveProductEnvironment(env, ...PRODUCT_ENVIRONMENT.providerUrl),
    providerModel: resolveProductEnvironment(env, ...PRODUCT_ENVIRONMENT.providerModel),
    providerRegion: resolveProductEnvironment(env, ...PRODUCT_ENVIRONMENT.providerRegion),
    secretStore: resolveProductEnvironment(env, ...PRODUCT_ENVIRONMENT.secretStore),
  };
}

function requiredProductEnvironment(
  value: string | undefined,
  canonicalName: string,
): string {
  if (!value) throw new Error(`${canonicalName} is required`);
  return value;
}

if (
  process.argv[1]
  // realpathSync matters on macOS, where launch paths such as
  // /var/folders/... (TMPDIR) and /tmp resolve through /private symlink
  // chains that import.meta.url collapses but pathToFileURL keeps literal.
  && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  runNativeInstallCli(process.argv.slice(2)).catch(error => {
    process.stderr.write(
      `MetaWork installer failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}
