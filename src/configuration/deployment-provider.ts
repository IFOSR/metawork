import type { AnyFusionConfigurationV2 } from './types.js';
import type { SecretStore } from './secret-store.js';

/**
 * 部署环境注入的模型凭据。
 *
 * 默认配置模板带着完整的角色语义、技能绑定与模型绑定，但**不带密钥** ——
 * 模板会进发布镜像、进仓库，密钥不能跟它走。缺的那一块由部署环境补：
 *
 * - 开发机：机器级 credentials.json 里就有这些 Provider 的 key，启动时按
 *   apiKeyRef 解析，模板直接可用；
 * - 托管实例：官方服务持有模型凭据，把它以环境变量注入实例，实例启动时
 *   写进自己的凭据库，并把角色绑到那个模型。
 *
 * 这样新实例启动后除了技能自己的 key（账户级、按用户填），不需要任何配置
 * 就能规划与执行。
 */
export interface DeploymentProviderBinding {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly modelId: string;
  /** 部署方指定的 Provider 引用名；缺省按 baseUrl 匹配模板里的 Provider。 */
  readonly providerRef?: string;
}

export interface DeploymentProviderEnv {
  /** 与 install-cli 的 provider 环境变量同名，两条首启路径共用一套契约。 */
  readonly METAWORK_PROVIDER_URL?: string;
  readonly METAWORK_PROVIDER_KEY?: string;
  readonly METAWORK_PROVIDER_MODEL?: string;
  readonly METAWORK_PROVIDER_REF?: string;
}

/**
 * 读取部署环境注入的模型绑定。三项齐全才算数 —— 缺一项就当没有注入，
 * 让调用方回落到既有路径（占位凭据 + 用户在设置页配置）。
 */
export function readDeploymentProviderBinding(
  env: DeploymentProviderEnv = process.env,
): DeploymentProviderBinding | null {
  const baseUrl = env.METAWORK_PROVIDER_URL?.trim();
  const apiKey = env.METAWORK_PROVIDER_KEY?.trim();
  const modelId = env.METAWORK_PROVIDER_MODEL?.trim();
  if (!baseUrl || !apiKey || !modelId) return null;
  const providerRef = env.METAWORK_PROVIDER_REF?.trim();
  return {
    baseUrl,
    apiKey,
    modelId,
    ...(providerRef ? { providerRef } : {}),
  };
}

export interface ApplyDeploymentProviderResult {
  readonly config: AnyFusionConfigurationV2;
  readonly providerRef: string;
  readonly modelRef: string;
  /** 模型绑定被改写的角色数。 */
  readonly reboundRoles: number;
}

/**
 * 把部署环境注入的模型写进凭据库，并把角色绑到它。
 *
 * 模板的模型绑定指向开发机专属的 Provider（凭据只存在于那台机器）。在部署
 * 环境里那些凭据不存在，只把密钥补上仍然不可用 —— 端点本身也不可达。因此
 * 部署环境的模型**取代**模板的模型绑定：角色的职责语义、技能绑定、适用/交接
 * 场景全部保留，只换「用哪个模型」。
 */
export async function applyDeploymentProviderBinding(input: {
  readonly binding: DeploymentProviderBinding;
  readonly config: AnyFusionConfigurationV2;
  readonly secretStore: SecretStore;
  /** 凭据写入的槽位（Provider 的 apiKeyRef）。 */
  readonly apiKeyRef: string;
}): Promise<ApplyDeploymentProviderResult> {
  const { binding, config, secretStore, apiKeyRef } = input;
  await secretStore.put(apiKeyRef as `file-secret:${string}`, binding.apiKey);

  const providerRef = binding.providerRef
    ?? Object.entries(config.providers)
      .find(([, provider]) => provider.baseUrl.replace(/\/+$/u, '') === binding.baseUrl.replace(/\/+$/u, ''))?.[0]
    ?? 'deployment-provider';
  // 复用模板里同 provider、同 modelId 的模型条目：同名模型会渲染成两条
  // （Pi 的 models.json 里 provider.models 出现重复 id），Executor 的运行时
  // 绑定校验要求「selected Model must exist exactly once」。
  const existingModel = Object.entries(config.models)
    .find(([, model]) => model.providerRef === providerRef && model.modelId === binding.modelId);
  const modelRef = existingModel?.[0] ?? 'deployment-model';

  const providers = {
    ...config.providers,
    [providerRef]: {
      ...(config.providers[providerRef] ?? {
        protocol: 'openai-compatible' as const,
        region: 'international' as const,
      }),
      baseUrl: binding.baseUrl,
      apiKeyRef,
      enabled: true,
    },
  };
  const models = {
    ...config.models,
    ...(existingModel ? {} : {
      [modelRef]: {
        providerRef,
        modelId: binding.modelId,
        capabilities: ['coding', 'long-context', 'planning', 'structured-output', 'tools'],
        reasoning: 'high',
        enabled: true,
      },
    }),
  };

  let reboundRoles = 0;
  const agentClasses = Object.fromEntries(
    Object.entries(config.agentClasses).map(([ref, agent]) => {
      if (agent.kind !== 'executor' && agent.kind !== 'planner') return [ref, agent];
      reboundRoles += 1;
      return [ref, { ...agent, modelPolicy: { mode: 'fixed' as const, modelRef } }];
    }),
  );

  return {
    config: { ...config, providers, models, agentClasses } as AnyFusionConfigurationV2,
    providerRef,
    modelRef,
    reboundRoles,
  };
}
