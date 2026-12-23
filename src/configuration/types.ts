import type { PermissionProfileId } from '../resource/types.js';
import type {
  ConfigurationRoutingCatalog,
  ExecutorAffordanceId,
  RoutingCapabilityId,
  SkillDescriptor,
} from '../routing/types.js';
import type { OpenRouterPublicFacts } from './openrouter-model-catalog.js';

export type ConfigurationRevisionId = string;

export type ProviderProtocol = 'openai-compatible' | 'openai-responses' | 'anthropic';

export interface ProviderDefinition {
  displayName?: string;
  /** System-owned connections are preserved by Settings but never user-editable. */
  systemManaged?: boolean;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKeyRef: string;
  region: string;
  enabled: boolean;
}

export type ModelCapability =
  | 'coding'
  | 'image-editing'
  | 'image-generation'
  | 'long-context'
  | 'planning'
  | 'structured-output'
  | 'tools'
  | 'vision';

export type ModelReasoningLevel = 'disabled' | 'low' | 'medium' | 'high';

export interface ModelRoutingNotes {
  summary?: string;
  strengths?: string[];
  limitations?: string[];
  preferredTaskTypes?: string[];
  avoidTaskTypes?: string[];
}

export type ModelMetadataSource = 'openrouter' | 'catalog' | 'user';

export interface ModelProfile {
  providerRef: string;
  modelId: string;
  /** System-owned models are hidden from the user model catalog. */
  systemManaged?: boolean;
  /** Public model description fetched from OpenRouter or supplied by the catalog. */
  description?: string;
  /** Structured public facts used as routing evidence; never treated as permissions. */
  publicFacts?: OpenRouterPublicFacts;
  capabilities: ModelCapability[];
  reasoning: ModelReasoningLevel;
  routingNotes?: ModelRoutingNotes;
  contextLimit?: number;

  latencyTier?: 'low' | 'medium' | 'high';
  qualityTier?: 'low' | 'medium' | 'high';

  enabled: boolean;
}

export const HARNESS_DRIVER_IDS = [
  'a2a-v1',
  'anyfusion-planner-host-v2',
  'pi-cli',
] as const;

export type HarnessDriverId = typeof HARNESS_DRIVER_IDS[number];
export type HarnessKind = 'planner' | 'executor';

export const HARNESS_EXECUTION_PROTOCOL_IDS = [
  'workspace-image-artifact-v1',
] as const;

export type HarnessExecutionProtocolId =
  typeof HARNESS_EXECUTION_PROTOCOL_IDS[number];

interface HarnessDefinitionBase {
  kind: HarnessKind;
  driverId: HarnessDriverId;
  supportsProbe: boolean;
  supportsAbort: boolean;
  supportsContinuation: boolean;
  enabled: boolean;
}

export interface LocalProcessHarnessDefinition extends HarnessDefinitionBase {
  transport: 'local-process';
  commandRef: string;
  args: string[];
}

export interface LocalCliHarnessDefinition extends HarnessDefinitionBase {
  transport: 'local-cli';
  command: string;
  args: string[];
}

export interface A2aHarnessDefinition extends HarnessDefinitionBase {
  transport: 'a2a';
  endpoint: string;
  authTokenRef: string;
}

export type HarnessDefinition =
  | LocalProcessHarnessDefinition
  | LocalCliHarnessDefinition
  | A2aHarnessDefinition;

export type ModelPolicy =
  | { mode: 'fixed'; modelRef: string }
  | {
      mode: 'auto';
      allowedModelRefs: string[];
      defaultModelRef?: string;
      fallback?: {
        enabled: boolean;
        order: string[];
      };
      objective?: AutoModelObjective;
    };

export type AutoModelObjective = Readonly<{
  priority: 'balanced' | 'quality' | 'latency';

  maxLatencyMs?: number;
  minimumQualityTier?: 'low' | 'medium' | 'high';
}>;

export type ExecutorManualAssertionTopic =
  | 'mission'
  | 'strength'
  | 'limitation'
  | 'preferred-task'
  | 'avoid-task'
  | 'model-contribution'
  | 'capability-policy'
  | 'delivery';

export type ExecutorCapabilityDisposition =
  | 'preferred'
  | 'allowed'
  | 'avoid'
  | 'disabled';

export interface ExecutorManualAssertion {
  topic: ExecutorManualAssertionTopic;
  text: string;
  target?: string;
  modelRef?: string;
  modelCapability?: ModelCapability;
  routingCapability?: RoutingCapabilityId;
  disposition?: ExecutorCapabilityDisposition;
}

export interface ExecutorManualUserProfile {
  sourceText: string;
  assertionsSourceFingerprint?: string;
  semanticReceipt?: string;
  assertions: ExecutorManualAssertion[];
}

export interface AgentClassDefinition {
  displayName?: string;
  responsibility?: string;
  kind: HarnessKind;
  harnessRef: string;
  modelPolicy: ModelPolicy;
  permissionProfileRef?: string;
  routingCapabilities: RoutingCapabilityId[];
  primaryUseCases: string[];
  avoidUseCases: string[];
  plannerAffordances: ExecutorAffordanceId[];
  skills: string[];
  mcpServers: string[];
  plugins: string[];
  generatedRuntimeRef: string;
  executorManual?: ExecutorManualUserProfile;
  enabled: boolean;
}

export interface PermissionProfileParameters {
  maxAdditionalReadPartitions?: number;
  allowedPublicDomains?: string[];
}

export interface PermissionProfile {
  profileId: PermissionProfileId;
  version: 1;
  parameters: PermissionProfileParameters;
}

export interface RuntimePolicy {
  /** @deprecated Account-wide Task gate; no longer enforced (see ADR-0037 amendment). */
  maxConcurrentTasks?: number;
  /** @deprecated Account-wide Attempt gate; no longer enforced. */
  maxConcurrentAttempts?: number;
  /**
   * @deprecated Internal budget, fixed by code (`ATTEMPTS_PER_TASK_BUDGET`).
   * A stored value is accepted and ignored.
   */
  maxConcurrentAttemptsPerTask?: number;
  /** Executing Conversations inside one Workspace. The only exposed limit. */
  maxConcurrentConversationsPerWorkspace?: number;
  schedulingAgingMs?: number;
  sameConversationQueueLimit?: number;
  executorIdleTimeoutMs?: number;
  probeTimeoutMs?: number;
}

export interface FeishuGatewayAccessPolicy {
  dm_policy: 'pairing' | 'allow_all' | 'allowlist';
  allowed_users: string[];
  group_policy: 'open' | 'disabled';
  require_mention: boolean;
}

export interface FeishuGatewayDeliveryPolicy {
  final_markdown_mode?: 'card' | 'post';
  fallback_mode?: 'file' | 'post';
  final_file_fallback?: boolean;
}

export interface FeishuGatewayPlatformDefinition {
  enabled: boolean;
  domain?: 'feishu' | 'lark';
  connection_mode?: 'websocket' | 'webhook';
  app_id?: string;
  app_secret_env?: string;
  event_port?: number;
  event_path?: string;
  verification_token?: string;
  encrypt_key_env?: string;
  access?: FeishuGatewayAccessPolicy;
  delivery?: FeishuGatewayDeliveryPolicy;
  home_channel?: string;
}

export interface GatewayConfig {
  enabled?: boolean;
  bindHost?: string;
  port?: number;
  platforms?: {
    feishu?: FeishuGatewayPlatformDefinition;
  };
}

/**
 * Optional Span routing advisor configuration (ADR-0033 amendment).
 *
 * `apiKeyRef` is a SecretStore reference written by the activation transaction;
 * the plaintext OpenRouter credential never enters the configuration revision,
 * Planner/Executor projections, generated runtimes, or logs.
 */
export interface SpanRoutingConfiguration {
  enabled: boolean;
  /**
   * Read-only identity left by revisions written before the decision model was
   * a Provider/Model choice. The adapter always sends the configured
   * `models[modelRef].modelId`.
   */
  model?: string;
  /** User-selected Provider/Model references. Legacy revisions may omit both. */
  providerRef?: string;
  modelRef?: string;
  /** Ordered Provider model references used when the primary cannot answer. */
  fallbackModelRefs?: string[];
  apiKeyRef?: string;
  timeoutMs: number;
}

export interface RoutingConfiguration {
  span?: SpanRoutingConfiguration;
}

/**
 * Long-term memory configuration (design §7).
 *
 * `enabled` is the product switch: when it is false there is no sidecar, no
 * request, no model cost and no index. The extraction model is chosen by the
 * user from the providers they already configured; the system never recommends,
 * never downgrades and never fills it in (D6).
 */
export interface MemoryConfiguration {
  enabled: boolean;
  /** Must reference an enabled `openai-compatible` provider. */
  providerRef?: string;
  /** Must belong to `providerRef`. */
  modelRef?: string;
  retrieval?: {
    maxResults?: number;
    maxChars?: number;
  };
  sidecar?: {
    port?: number;
    dataDir?: string;
    autoStart?: boolean;
  };
}

/** Defaults applied when the memory section is absent or partially specified. */
export const MEMORY_DEFAULTS = {
  retrieval: { maxResults: 5, maxChars: 2_000 },
  sidecar: { port: 8420, autoStart: true },
} as const;

export interface AnyFusionConfigurationV2 {
  schemaVersion: 2;
  providers: Record<string, ProviderDefinition>;
  models: Record<string, ModelProfile>;
  harnesses: Record<string, HarnessDefinition>;
  agentClasses: Record<string, AgentClassDefinition>;
  permissionProfiles: Record<string, PermissionProfile>;
  runtimePolicy: RuntimePolicy;
  gateway: GatewayConfig;
  /**
   * Optional additive routing section. Revisions created before this field
   * existed parse unchanged and keep their original content hash.
   */
  routing?: RoutingConfiguration;
  /**
   * Optional additive memory section. Revisions created before this field
   * existed parse unchanged and keep their original content hash; memory is
   * disabled until the user turns it on.
   */
  memory?: MemoryConfiguration;
}

export type ConfigurationSnapshot = Readonly<{
  revisionId: ConfigurationRevisionId;
  contentHash: string;
  config: AnyFusionConfigurationV2;
  /**
   * 该修订钉住的 Skill 目录（名称 + 描述）。
   *
   * Skill 描述来自 SKILL.md —— 它随发布产物或用户目录变化，不是配置字段。
   * 但 Planner 的路由依据必须与 Executor 实际物化的能力同源，所以目录在
   * 激活时解析一次并钉进修订，此后该修订的画像不再随磁盘漂移。
   *
   * 旧修订没有该文件时为空目录：能力画像退回到「只列技能名」。
   */
  skills?: readonly SkillDescriptor[];
}>;

/**
 * 一个 Skill 的可路由事实。
 *
 * 定义在路由层（Skill 属于路由语义）；这里转出以保持既有引用面。
 */
export type { SkillDescriptor } from '../routing/types.js';

export interface PlannerModelProfile {
  id: string;
  providerRef: string;
  /** Provider model id (what the API expects), never the internal ref. */
  modelId: string;
  description?: string;
  publicFacts?: OpenRouterPublicFacts;
  capabilities: ModelCapability[];
  reasoning: ModelReasoningLevel;
  routingNotes?: ModelRoutingNotes;
  region: string;
  contextLimit?: number;

  latencyTier?: 'low' | 'medium' | 'high';
  qualityTier?: 'low' | 'medium' | 'high';

}

export type PlannerConfigurationView = Readonly<{
  revisionId: ConfigurationRevisionId;
  contentHash: string;
  models: PlannerModelProfile[];
  planner?: Readonly<{
    harnessRef: string;
    modelPolicy: ModelPolicy;
  }>;
  routingCatalog: ConfigurationRoutingCatalog;
  executorCapabilityManuals?: PlannerExecutorCapabilityManual[];
}>;

export interface PlannerExecutorCapabilityManual {
  agentClassRef: string;
  configurationRevision: ConfigurationRevisionId;
  markdown: string;
  sourceFingerprint: string;
  routableCapabilities: RoutingCapabilityId[];
  /**
   * 该 Executor 携带的 Skill 及其描述。
   *
   * 描述是 Skill 包的 frontmatter —— 做什么、何时用。它是 Planner 判断
   * 「这个子任务要不要指定 Executor 先经该技能取回事实来源」的依据。
   */
  skills?: readonly SkillDescriptor[];
  capabilities: Array<{
    capabilityId: RoutingCapabilityId;
    support: 'supported' | 'unsupported';
    routingDisposition: ExecutorCapabilityDisposition;
    evidence: Array<{
      kind:
        | 'model-system-known'
        | 'model-provider-declared'
        | 'model-user-confirmed'
        | 'executor-affordance'
        | 'harness-support'
        | 'executor-declaration';
      modelRef?: string;
      detail: string;
    }>;
    unresolvedReasons: string[];
  }>;
  tags: {
    bestFit: string[];
    avoid: string[];
  };
}

export interface ControlAgentClassConfiguration {
  /** Revision-pinned tool conditions used to interpret natural-language evidence. */
  plannerAffordances?: ExecutorAffordanceId[];
  displayName?: string;
  responsibility?: string;
  kind: HarnessKind;
  harnessRef: string;
  /** 受控真实 Driver 标识（来自 Harness 定义），供兼容性判断，不推断实现。 */
  driverId: HarnessDriverId;
  modelPolicy: ModelPolicy;
  permissionProfileRef: string | null;
  routingCapabilities: RoutingCapabilityId[];
  /**
   * 该 Executor 携带的 Skill（绑定期事实 + 修订钉住的描述）。
   *
   * 名字集合等于配置里的绑定集合：准入期的技能约束必须与物化依据同源，
   * 否则会出现「名字对但包未物化」的假阳性。描述只是附加信息，供 Router 与
   * 排序判断这个技能管哪类事实。
   */
  skills: readonly SkillDescriptor[];
  /** 该 Executor 自述的适用场景；派发排序按它与目标的匹配度排角色。 */
  primaryUseCases: string[];
  /** 该 Executor 自述的交接场景；命中目标时该角色排到最后。 */
  avoidUseCases: string[];
  modelCapabilities?: Record<string, ModelCapability[]>;
  enabled: boolean;
  transport: HarnessDefinition['transport'];
  supportsProbe: boolean;
  supportsAbort: boolean;
  supportsContinuation: boolean;
}

export type ControlConfigurationView = Readonly<{
  revisionId: ConfigurationRevisionId;
  contentHash: string;
  agentClasses: Record<string, ControlAgentClassConfiguration>;
  models: Record<string, {
    providerRef: string;
    modelId: string;
    description?: string;
    publicFacts?: OpenRouterPublicFacts;
    routingNotes?: ModelRoutingNotes;
    capabilities: ModelCapability[];
    reasoning: ModelReasoningLevel;
    contextLimit?: number;

    latencyTier?: 'low' | 'medium' | 'high';
    qualityTier?: 'low' | 'medium' | 'high';

    enabled: boolean;
  }>;
  providers: Record<string, {
    displayName?: string;
    enabled: boolean;
  }>;
  permissionProfiles: Record<string, PermissionProfile>;
  runtimePolicy: RuntimePolicy;
  /**
   * Kernel-safe Span policy. Deliberately excludes `apiKeyRef`: only the
   * Server-side Span adapter may resolve the credential for a revision.
   */
  spanRouting?: Readonly<{
    enabled: boolean;
    /** Legacy revision identity; the configured model id is authoritative. */
    model?: string;
    providerRef?: string;
    modelRef?: string;
    fallbackModelRefs?: readonly string[];
    timeoutMs: number;
  }>;
}>;

export type RuntimeConfigurationView = Readonly<{
  revisionId: ConfigurationRevisionId;
  contentHash: string;
  schemaVersion: 2;
  providers: Record<string, ProviderDefinition>;
  models: Record<string, ModelProfile>;
  harnesses: Record<string, HarnessDefinition>;
  agentClasses: Record<string, AgentClassDefinition>;
  permissionProfiles: Record<string, PermissionProfile>;
  runtimePolicy: RuntimePolicy;
  gateway: GatewayConfig;
  /**
   * 该修订钉住的 Skill 目录（名称 + 描述）。
   *
   * Router 的决策模型需要技能描述来判断哪个角色真正具备该工序需要的能力；
   * 描述属于修订事实，所以随修订一起传下去。
   */
  skills?: readonly SkillDescriptor[];
  /** Server-only: carries the Span credential reference for the adapter. */
  routing?: RoutingConfiguration;
}>;

/** Effective driver configuration for one authorized Provider/Model. No secrets. */
export interface ExecutorRuntimeConfiguration {
  readonly provider: Readonly<Record<string, unknown>>;
  readonly model?: Readonly<Record<string, unknown>>;
  readonly settings: Readonly<Record<string, unknown>>;
}

export interface ExecutorRuntimeConfigurationManifest {
  readonly driverId: string;
  readonly protocol: ProviderDefinition['protocol'];
  readonly baseUrl: string;
  readonly modelId: string;
  readonly permissionProfileRef: string;
  readonly runtimeConfiguration?: ExecutorRuntimeConfiguration;
}

export type RuntimePrivateConfigurationBinding = Readonly<{
  manifest?: ExecutorRuntimeConfigurationManifest;
  revisionId: ConfigurationRevisionId;
  bindingFingerprint: string;
  environment?: Readonly<Record<string, string>>;
  /**
   * 该 AgentClass 携带的 Skill 包清单。Executor 物化时按此拷贝到
   * attempt home 的 Pi user scope。
   *
   * 描述（Skill 包 frontmatter）一并带出：Executor 的 attempt 上下文要
   * 明确「这个技能负责哪类事实」，否则模型只知道技能存在，不知道何时用。
   */
  skillPackages?: readonly Readonly<{ name: string; description: string; rootPath: string }>[];
}>;

export type ConfigurationServicePort = Readonly<{
  getActiveSnapshot(): Promise<ConfigurationSnapshot>;
  getSnapshot(revisionId: ConfigurationRevisionId): Promise<ConfigurationSnapshot>;
  getPlannerView(revisionId: ConfigurationRevisionId): Promise<PlannerConfigurationView>;
  getControlView(revisionId: ConfigurationRevisionId): Promise<ControlConfigurationView>;
  getRuntimeBinding(
    revisionId: ConfigurationRevisionId,
    agentClassId: string,
    modelRef: string,
  ): Promise<RuntimePrivateConfigurationBinding>;
}>;
