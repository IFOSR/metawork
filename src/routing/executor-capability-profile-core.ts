import { createHash } from 'node:crypto';
import type {
  AgentClassDefinition,
  ExecutorCapabilityDisposition,
  HarnessDefinition,
  ModelCapability,
  ModelProfile,
  PlannerExecutorCapabilityManual,
  ProviderDefinition,
  SkillDescriptor,
} from '../configuration/types.js';
import {
  knownModelCapabilities,
  mergeKnownModelCapabilities,
} from '../configuration/model-capability-catalog.js';
import { harnessDriverCatalogEntry } from '../configuration/harness-driver-catalog.js';
import {
  ROUTING_CAPABILITY_IDS,
  ROUTING_CAPABILITY_REGISTRY,
  type RoutingCapabilityId,
} from './types.js';

export interface ExecutorCapabilityProfileInput {
  agentClassRef: string;
  agentClass: AgentClassDefinition;
  models: Readonly<Record<string, ModelProfile>>;
  providers: Readonly<Record<string, Pick<ProviderDefinition, 'enabled' | 'region'>>>;
  configurationRevision: string;
  harness?: Pick<HarnessDefinition, 'driverId'>;
  /**
   * 该修订钉住的 Skill 目录。
   *
   * 只有本 AgentClass 真正携带的技能进入画像 —— 未绑定的技能不是这个
   * Executor 的能力。目录为空时画像退回到「只列技能名」。
   */
  skills?: readonly SkillDescriptor[];
}

export interface EffectiveExecutorModel {
  modelRef: string;
  model: ModelProfile;
  capabilitySources: Partial<Record<
    ModelCapability,
    'model-system-known' | 'model-provider-declared' | 'model-user-confirmed'
  >>;
}

export interface ExecutorCapabilityProfileCore {
  schemaVersion: 1;
  agentClassRef: string;
  configurationRevision: string;
  sourceFingerprint: string;
  effectiveModels: EffectiveExecutorModel[];
  capabilities: PlannerExecutorCapabilityManual['capabilities'];
  routableCapabilities: RoutingCapabilityId[];
  modelCapabilities: Record<string, ModelCapability[]>;
  /** 本 Executor 携带的技能及其描述。 */
  skills: readonly SkillDescriptor[];
}

const MODEL_CAPABILITY_TO_ROUTING: Partial<Record<ModelCapability, RoutingCapabilityId>> = {
  'image-editing': 'image-editing',
  'image-generation': 'image-generation',
};

/**
 * 该 AgentClass 携带的技能：名字来自绑定，描述来自修订钉住的目录。
 *
 * 名字集合永远等于绑定集合 —— 描述只是附加信息，绑定之外的技能不是这个
 * Executor 的能力。目录里没有该技能时描述为空：画像仍如实反映「带着这个
 * 技能」，而它此刻能否物化由执行层判断。
 */
export function resolveAgentClassSkills(
  boundSkills: readonly string[],
  catalog: readonly SkillDescriptor[] | undefined,
): SkillDescriptor[] {
  const catalogByName = new Map((catalog ?? []).map(skill => [skill.name, skill]));
  return [...new Set(boundSkills)]
    .map(name => ({ name, description: catalogByName.get(name)?.description ?? '' }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

export function compileExecutorCapabilityProfileCore(
  input: ExecutorCapabilityProfileInput,
): ExecutorCapabilityProfileCore {
  if (input.agentClass.kind !== 'executor') {
    throw new Error(`capability profile requires an Executor AgentClass: ${input.agentClassRef}`);
  }

  const policyModelRefs = input.agentClass.modelPolicy.mode === 'fixed'
    ? [input.agentClass.modelPolicy.modelRef]
    : input.agentClass.modelPolicy.allowedModelRefs;
  const allowedModelRefs = new Set(policyModelRefs);
  const userConfirmedByModel = collectUserConfirmedModelCapabilities(
    input.agentClass,
    allowedModelRefs,
  );
  const effectiveModels = policyModelRefs
    .map(modelRef => buildEffectiveModel(
      modelRef,
      input.models[modelRef],
      input.providers,
      userConfirmedByModel.get(modelRef) ?? new Set(),
    ))
    .filter((value): value is EffectiveExecutorModel => value !== null);
  const capabilityPolicies = collectCapabilityPolicies(input.agentClass);
  const candidateCapabilities = new Set<RoutingCapabilityId>([
    ...input.agentClass.routingCapabilities,
    ...capabilityPolicies.keys(),
  ]);
  // New baseline agents declare their actual tool operations, not a research /
  // engineering role. Retain historical explicitly declared delivery contracts.
  if (input.agentClass.routingCapabilities.length === 0) {
    for (const [id, definition] of Object.entries(ROUTING_CAPABILITY_REGISTRY)) {
      if (definition.requiredModelCapabilities.length === 0
        && definition.requiredAffordances.length > 0
        && definition.requiredAffordances.every(affordance => input.agentClass.plannerAffordances.includes(affordance))) {
        candidateCapabilities.add(id as RoutingCapabilityId);
      }
    }
  }
  for (const assertion of input.agentClass.executorManual?.assertions ?? []) {
    if (assertion.topic === 'model-contribution' && assertion.modelCapability) {
      const routingCapability = MODEL_CAPABILITY_TO_ROUTING[assertion.modelCapability];
      if (routingCapability) candidateCapabilities.add(routingCapability);
    }
  }

  for (const model of effectiveModels) {
    for (const modelCapability of model.model.capabilities) {
      const routingCapability = MODEL_CAPABILITY_TO_ROUTING[modelCapability];
      if (routingCapability) candidateCapabilities.add(routingCapability);
    }
  }

  const capabilities = [...candidateCapabilities]
    .sort((left, right) => left.localeCompare(right))
    .map(capabilityId => compileCapability(
      capabilityId,
      input.agentClass,
      effectiveModels,
      capabilityPolicies.get(capabilityId),
      resolveHarnessExecutionProtocols(input),
    ));
  const modelCapabilities = Object.fromEntries(effectiveModels.map(model => [
    model.modelRef,
    [...model.model.capabilities],
  ]));
  const routableCapabilities = capabilities
    .filter(capability => (
      capability.support === 'supported'
      && capability.routingDisposition !== 'disabled'
    ))
    .map(capability => capability.capabilityId)
    .sort((left, right) => left.localeCompare(right));
  // 技能名来自配置（AgentClass 绑定了哪些技能），描述来自修订钉住的目录。
  // 未绑定的技能不是这个 Executor 的能力，写进去会让 Planner 误判路由依据；
  // 旧修订没有目录时只剩名字 —— 画像仍如实反映「带着这个技能」。
  const skills = resolveAgentClassSkills(input.agentClass.skills, input.skills);
  const sourceFingerprint = fingerprint({
    schemaVersion: 1,
    agentClassRef: input.agentClassRef,
    agentClass: profileFingerprintAgentClass(input.agentClass),
    models: effectiveModels,
    providers: Object.fromEntries(
      policyModelRefs
        .map(modelRef => input.models[modelRef]?.providerRef)
        .filter((providerRef): providerRef is string => Boolean(providerRef))
        .sort()
        .map(providerRef => [providerRef, input.providers[providerRef] ?? null]),
    ),
    capabilities,
    modelCapabilities,
    skills,
  });

  return {
    schemaVersion: 1,
    agentClassRef: input.agentClassRef,
    configurationRevision: input.configurationRevision,
    sourceFingerprint,
    effectiveModels,
    capabilities,
    routableCapabilities,
    modelCapabilities,
    skills,
  };
}

function profileFingerprintAgentClass(
  agentClass: AgentClassDefinition,
): AgentClassDefinition {
  if (!agentClass.executorManual) return agentClass;
  const { semanticReceipt: _semanticReceipt, ...executorManual } =
    agentClass.executorManual;
  return {
    ...agentClass,
    executorManual,
  };
}

function buildEffectiveModel(
  modelRef: string,
  configured: ModelProfile | undefined,
  providers: ExecutorCapabilityProfileInput['providers'],
  userConfirmed: ReadonlySet<ModelCapability>,
): EffectiveExecutorModel | null {
  if (
    !configured
    || !configured.enabled
    || providers[configured.providerRef]?.enabled === false
  ) {
    return null;
  }

  const known = new Set(knownModelCapabilities(configured.modelId) as ModelCapability[]);
  const declared = new Set(configured.capabilities);
  const capabilities = [...new Set([
    ...mergeKnownModelCapabilities(configured.modelId, configured.capabilities),
    ...userConfirmed,
  ])].sort((left, right) => left.localeCompare(right));
  const capabilitySources: EffectiveExecutorModel['capabilitySources'] = {};
  for (const capability of capabilities) {
    capabilitySources[capability] = known.has(capability)
      ? 'model-system-known'
      : declared.has(capability)
        ? 'model-provider-declared'
        : 'model-user-confirmed';
  }

  return {
    modelRef,
    model: {
      ...configured,
      capabilities,
    },
    capabilitySources,
  };
}

function collectUserConfirmedModelCapabilities(
  agentClass: AgentClassDefinition,
  allowedModelRefs: ReadonlySet<string>,
): Map<string, Set<ModelCapability>> {
  const result = new Map<string, Set<ModelCapability>>();
  for (const assertion of agentClass.executorManual?.assertions ?? []) {
    if (
      assertion.topic !== 'model-contribution'
      || !assertion.modelRef
      || !assertion.modelCapability
      || !allowedModelRefs.has(assertion.modelRef)
    ) {
      continue;
    }
    const capabilities = result.get(assertion.modelRef) ?? new Set<ModelCapability>();
    capabilities.add(assertion.modelCapability);
    result.set(assertion.modelRef, capabilities);
  }
  return result;
}

function collectCapabilityPolicies(
  agentClass: AgentClassDefinition,
): Map<RoutingCapabilityId, ExecutorCapabilityDisposition> {
  const result = new Map<RoutingCapabilityId, ExecutorCapabilityDisposition>();
  for (const assertion of agentClass.executorManual?.assertions ?? []) {
    if (
      assertion.topic === 'capability-policy'
      && assertion.routingCapability
      && assertion.disposition
    ) {
      result.set(assertion.routingCapability, assertion.disposition);
    }
  }
  return result;
}

function compileCapability(
  capabilityId: RoutingCapabilityId,
  agentClass: AgentClassDefinition,
  models: readonly EffectiveExecutorModel[],
  disposition: ExecutorCapabilityDisposition | undefined,
  harnessExecutionProtocols: readonly string[],
): PlannerExecutorCapabilityManual['capabilities'][number] {
  const definition = ROUTING_CAPABILITY_REGISTRY[capabilityId];
  const evidence: PlannerExecutorCapabilityManual['capabilities'][number]['evidence'] = [];
  const unresolvedReasons: string[] = [];

  if (agentClass.routingCapabilities.includes(capabilityId)) {
    evidence.push({
      kind: 'executor-declaration',
      detail: `Executor 配置声明 ${capabilityId}`,
    });
  }

  for (const affordance of definition.requiredAffordances) {
    if (agentClass.plannerAffordances.includes(affordance)) {
      evidence.push({
        kind: 'executor-affordance',
        detail: `Executor 提供 ${affordance}`,
      });
    } else {
      unresolvedReasons.push(`Executor 缺少受控能力 ${affordance}`);
    }
  }

  for (const requiredProtocol of definition.requiredHarnessProtocols) {
    if (harnessExecutionProtocols.includes(requiredProtocol)) {
      evidence.push({
        kind: 'harness-support',
        detail: `Harness 支持执行与产物协议 ${requiredProtocol}`,
      });
    } else {
      unresolvedReasons.push(
        `当前 Harness 缺少 ${capabilityId} 所需的执行与产物协议 ${requiredProtocol}`,
      );
    }
  }

  for (const requiredModelCapability of definition.requiredModelCapabilities) {
    const supportingModels = models.filter(model => (
      model.model.capabilities.includes(requiredModelCapability as ModelCapability)
    ));
    if (supportingModels.length === 0) {
      unresolvedReasons.push(
        `当前模型池没有可用模型提供 ${requiredModelCapability} 能力`,
      );
      continue;
    }
    for (const supportingModel of supportingModels) {
      const capability = requiredModelCapability as ModelCapability;
      evidence.push({
        kind: supportingModel.capabilitySources[capability] ?? 'model-provider-declared',
        modelRef: supportingModel.modelRef,
        detail: `模型 ${supportingModel.modelRef} 提供 ${requiredModelCapability}`,
      });
    }
  }

  return {
    capabilityId,
    support: unresolvedReasons.length === 0 ? 'supported' : 'unsupported',
    routingDisposition: disposition ?? 'allowed',
    evidence,
    unresolvedReasons,
  };
}

function resolveHarnessExecutionProtocols(
  input: ExecutorCapabilityProfileInput,
): readonly string[] {
  if (!input.harness) return [];
  return harnessDriverCatalogEntry(input.harness.driverId)?.executionProtocols ?? [];
}

export function routingCapabilityForModelCapability(
  capability: ModelCapability,
): RoutingCapabilityId | undefined {
  return MODEL_CAPABILITY_TO_ROUTING[capability];
}

export function isRoutingCapabilityId(value: string): value is RoutingCapabilityId {
  return ROUTING_CAPABILITY_IDS.includes(value as RoutingCapabilityId);
}

function fingerprint(value: unknown): string {
  return `sha256:${createHash('sha256').update(stableJson(value)).digest('hex')}`;
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, nested]) => `${JSON.stringify(key)}:${stableJson(nested)}`)
    .join(',')}}`;
}
