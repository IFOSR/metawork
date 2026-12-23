import type {
  HarnessExecutionProtocolId,
  ModelCapability,
} from '../configuration/types.js';

/**
 * 一个 Skill 的可路由事实。
 *
 * 描述是 Skill 包的 frontmatter（做什么、何时用），是模型唯一的路由依据。
 * 它定义在路由层：Skill 属于路由语义，配置层从这里引用（方向单一）。
 */
export interface SkillDescriptor {
  readonly name: string;
  readonly description: string;
}

/**
 * Skill 名称规则，与 Pi 的 `validateName` 保持一致。
 *
 * 这是 Skill 名的唯一权威规则：包的 frontmatter、用户登记的目录、以及工序单
 * 声明的必需 Skill 都必须匹配它，否则同一个名字在不同入口有不同的判定。
 * 定义在路由层，让配置层、工作图结构层与 Planner schema 共用一份。
 */
export const SKILL_NAME_PATTERN = /^[a-z0-9-]{1,64}$/u;

export const ROUTING_CAPABILITY_IDS = [
  'current-web-research',
  'image-editing',
  'image-generation',
  'document-processing',
  'workspace-engineering',
] as const;

export type RoutingCapabilityId = typeof ROUTING_CAPABILITY_IDS[number];

export const EXECUTOR_AFFORDANCE_IDS = [
  'public-web-fetch',
  'public-web-search',
  'source-citation',
  'workspace-command-validation',
  'workspace-read-write',
] as const;

export type ExecutorAffordanceId = typeof EXECUTOR_AFFORDANCE_IDS[number];

export interface RoutingCapabilityDefinition {
  deliveryContract: string;
  requiredAffordances: readonly ExecutorAffordanceId[];
  requiredModelCapabilities: readonly string[];
  requiredHarnessProtocols: readonly HarnessExecutionProtocolId[];
  recoverySafety: 'read_only' | 'workspace_reconcilable' | 'external_non_idempotent';
}

export const ROUTING_CAPABILITY_REGISTRY = {
  'current-web-research': {
    deliveryContract:
      '研究当前公共网络信息，保留可追溯来源，并交付有来源支撑的结论。',
    requiredAffordances: ['public-web-search', 'public-web-fetch', 'source-citation'],
    requiredModelCapabilities: [],
    requiredHarnessProtocols: [],
    recoverySafety: 'read_only',
  },
  'image-editing': {
    deliveryContract:
      '使用明确支持图片编辑的模型处理输入图片，并交付可验证的图片产物。',
    requiredAffordances: [],
    requiredModelCapabilities: ['image-editing'],
    requiredHarnessProtocols: ['workspace-image-artifact-v1'],
    recoverySafety: 'workspace_reconcilable',
  },
  'image-generation': {
    deliveryContract:
      '使用明确支持图片生成的模型根据文本要求生成图片，并交付可验证的图片产物。',
    requiredAffordances: [],
    requiredModelCapabilities: ['image-generation'],
    requiredHarnessProtocols: ['workspace-image-artifact-v1'],
    recoverySafety: 'workspace_reconcilable',
  },
  'document-processing': {
    deliveryContract:
      '读取用户提供的文档附件，提取并处理其中的内容，再交付可验证的结果。',
    requiredAffordances: ['workspace-read-write'],
    requiredModelCapabilities: [],
    requiredHarnessProtocols: [],
    recoverySafety: 'workspace_reconcilable',
  },
  'workspace-engineering': {
    deliveryContract:
      '在受控工作区理解、修改和验证代码或文本文件，并交付变更或产物。',
    requiredAffordances: ['workspace-read-write', 'workspace-command-validation'],
    requiredModelCapabilities: [],
    requiredHarnessProtocols: [],
    recoverySafety: 'workspace_reconcilable',
  },
} as const satisfies Record<RoutingCapabilityId, RoutingCapabilityDefinition>;

const modelRequirementsForRoutingCapability = (
  capability: RoutingCapabilityId,
): readonly string[] => ROUTING_CAPABILITY_REGISTRY[capability].requiredModelCapabilities;

interface ModelDerivedAgentClass {
  routingCapabilities: readonly RoutingCapabilityId[];
  modelPolicy:
    | { mode: 'fixed'; modelRef: string }
    | { mode: 'auto'; allowedModelRefs: readonly string[] };
}

interface ModelDerivedModel {
  providerRef: string;
  capabilities: readonly string[];
  enabled: boolean;
}

export function deriveAgentClassRoutingCapabilities(
  agentClass: ModelDerivedAgentClass,
  models: Readonly<Record<string, ModelDerivedModel>>,
  providers?: Readonly<Record<string, { enabled: boolean }>>,
): RoutingCapabilityId[] {
  const modelRefs = agentClass.modelPolicy.mode === 'fixed'
    ? [agentClass.modelPolicy.modelRef]
    : agentClass.modelPolicy.allowedModelRefs;
  const modelCapabilities = modelRefs.flatMap(modelRef => {
    const model = models[modelRef];
    if (!model || !model.enabled || providers?.[model.providerRef]?.enabled === false) return [];
    return model.capabilities;
  });
  const derived = Object.entries(ROUTING_CAPABILITY_REGISTRY)
    .filter(([, definition]) => (
      definition.requiredModelCapabilities.length > 0
      && definition.requiredModelCapabilities.every(
        capability => modelCapabilities.includes(capability),
      )
    ))
    .map(([capability]) => capability as RoutingCapabilityId);
  return [...new Set([...agentClass.routingCapabilities, ...derived])]
    .sort((left, right) => left.localeCompare(right));
}

export function requiredModelCapabilitiesForRoutingCapabilities(
  routingCapabilities: readonly RoutingCapabilityId[],
): string[] {
  return [...new Set(routingCapabilities.flatMap(
    modelRequirementsForRoutingCapability,
  ))].sort((left, right) => left.localeCompare(right));
}

export interface PlannerRoutingCapabilityDefinition {
  id: RoutingCapabilityId;
  deliveryContract: string;
}

export interface ConfigurationCatalogAgentClass {
  id: string;
  responsibility?: string;
  routingCapabilities: RoutingCapabilityId[];
  /**
   * 该 Executor 自述的适用场景（有界副本）。
   *
   * Planner 声明 preferredAgentClassRefs 的依据：它要知道每个角色「管什么」
   * 才能排出有意义的偏好链。决策请求与派发兜底排序读的是同一份事实。
   */
  primaryUseCases: readonly string[];
  /** 该 Executor 自述的交接场景（有界副本）。 */
  avoidUseCases: readonly string[];
  capabilityPreferences: Array<{
    capabilityId: RoutingCapabilityId;
    disposition: 'preferred' | 'allowed' | 'avoid';
  }>;
  modelCapabilities?: Record<string, ModelCapability[]>;
  /**
   * 本 Executor 携带的技能及其描述。
   *
   * 描述是 Skill 包的 frontmatter —— 做什么、何时用。它与能力画像手册里的
   * 「可用技能」段同源（同一个 source fingerprint），这里只是机器可读的形式，
   * 供 Planner 做路由判断。
   */
  skills?: readonly SkillDescriptor[];
  profileFingerprint: string;
  modelPolicy:
    | { mode: 'fixed'; modelRef: string }
    | {
        mode: 'auto';
        allowedModelRefs: string[];
        defaultModelRef?: string;
        fallback?: {
          enabled: boolean;
          order: string[];
        };
      };
}

export interface ConfigurationRoutingCatalog {
  version: 2;
  configurationRevision: string;
  capabilities: PlannerRoutingCapabilityDefinition[];
  agentClasses: ConfigurationCatalogAgentClass[];
}

export function deriveRecoverySafety(
  requiredCapabilities: readonly string[],
): RoutingCapabilityDefinition['recoverySafety'] {
  let result: RoutingCapabilityDefinition['recoverySafety'] = 'read_only';
  for (const capability of requiredCapabilities) {
    const definition: RoutingCapabilityDefinition | undefined = ROUTING_CAPABILITY_REGISTRY[capability as RoutingCapabilityId];
    if (!definition) return 'external_non_idempotent';
    if (definition.recoverySafety === 'external_non_idempotent') return 'external_non_idempotent';
    if (definition.recoverySafety === 'workspace_reconcilable') result = 'workspace_reconcilable';
  }
  return result;
}
