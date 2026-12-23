import { createHash } from 'node:crypto';
import type {
  ControlConfigurationView,
  ModelCapability,
} from '../configuration/types.js';
import type {
  WorkGraphProposal,
  WorkGraphSubtask,
} from '../work-graph/types.js';
import {
  filterEligibleModelCandidates,
  type AutoModelCandidate,
  type AutoModelRequirements,
  type RejectedModelCandidate,
} from './auto-model-resolver.js';
import { projectConfigurationCandidates } from './configuration-candidate-projection.js';
import { inferRoutingCapabilitiesFromText } from './routing-capability-semantics.js';
import { requiredModelCapabilitiesForRoutingCapabilities } from './types.js';

/**
 * Pure, shared plan-routing candidate resolution.
 *
 * The Router candidate builder and admission use this one module so
 * a candidate can never be scored under a looser rule than the one that
 * authorizes it. It returns candidate facts only; it never authorizes work,
 * creates a binding decision, or performs I/O.
 */

export interface PlanSubtaskCandidateGroup {
  agentClassRef: string;
  /** Stable configuration order; carries no semantic preference. */
  bindingIndex: number;
  harnessRef: string;
  permissionProfileRef: string;
  eligible: readonly AutoModelCandidate[];
  rejected: readonly RejectedModelCandidate[];
  /** Present when the AgentClass itself is not a valid executor binding. */
  error?: string;
}

export interface PlanSubtaskCandidateResolution {
  subtaskId: string;
  groups: PlanSubtaskCandidateGroup[];
}

export interface PlanRoutingCandidateIdentity {
  agentClassRef: string;
  providerRef: string;
  modelRef: string;
}

/**
 * Computes the hard-eligible candidate groups for one Subtask.
 *
 * `unavailableAgentClasses` mirrors the Kernel availability rule so Span is
 * never asked about an Executor the Kernel would reject. Kernel keeps using the
 * unfiltered groups for its existing deferred-availability handling and passes
 * the same set when it re-derives the candidate fingerprint.
 */
export function planSubtaskCandidateGroups(input: {
  configuration: ControlConfigurationView;
  subtask: WorkGraphSubtask;
  unavailableAgentClasses?: ReadonlySet<string>;
}): PlanSubtaskCandidateGroup[] {
  const { configuration, subtask } = input;
  const unavailable = input.unavailableAgentClasses ?? new Set<string>();
  const requirements: AutoModelRequirements = {
    requiredCapabilities: requiredModelCapabilitiesForRoutingCapabilities(
      subtask.requiredCapabilities,
    ) as ModelCapability[],
    preferredCapabilities: [],
    contextTokens: 1_024,
    taskText: [
      subtask.title,
      subtask.goal,
      ...subtask.acceptance.map(item => item.description),
    ].join('\n'),
  };
  const groups: PlanSubtaskCandidateGroup[] = [];
  // 技能约束：声明了必需 Skill 的工序只有携带全部所需 Skill 的 Executor 才能
  // 承接。能力画像里的「可用」不等于「这次能拿到」——Executor 实际携带的
  // Skill 才是该工序能否完成的依据。
  const requiredSkills = subtask.requiredSkills ?? [];
  const classes = Object.entries(configuration.agentClasses)
    .filter(([, agentClass]) => agentClass.enabled && agentClass.kind === 'executor'
      && agentClass.transport === 'local-cli' && agentClass.driverId === 'pi-cli'
      && subtask.requiredCapabilities.every(capability => agentClass.routingCapabilities.includes(capability))
      // 技能约束：声明了必需 Skill 的工序只有携带全部所需 Skill 的 Executor 才能
      // 承接。能力画像里的「可用」不等于「这次能拿到」——Executor 实际携带的
      // Skill 才是该工序能否完成的依据。
      && requiredSkills.every(skill => (agentClass.skills ?? []).some(
        entry => entry.name === skill,
      )))
    .sort(([left], [right]) => left.localeCompare(right));
  classes.forEach(([agentClassRef, agentClass], bindingIndex) => {
    const permissionProfileRef = agentClass.permissionProfileRef ?? '';
    if (!permissionProfileRef || !configuration.permissionProfiles[permissionProfileRef]) {
      groups.push({
        agentClassRef: agentClassRef,
        bindingIndex,
        harnessRef: agentClass.harnessRef,
        permissionProfileRef,
        eligible: [],
        rejected: [],
        error: 'permission_profile_unavailable',
      });
      return;
    }
    if (unavailable.has(agentClassRef)) {
      groups.push({
        agentClassRef: agentClassRef,
        bindingIndex,
        harnessRef: agentClass.harnessRef,
        permissionProfileRef,
        eligible: [],
        rejected: [],
        error: 'agent_class_unavailable',
      });
      return;
    }
    const candidates = projectConfigurationCandidates(
      configuration,
      agentClassRef,
      { mode: agentClass.modelPolicy.mode },
    );
    const { eligible, rejected } = filterEligibleModelCandidates({
      policy: agentClass.modelPolicy,
      candidates,
      requirements,
    });
    groups.push({
      agentClassRef: agentClassRef,
      bindingIndex,
      harnessRef: agentClass.harnessRef,
      permissionProfileRef,
      eligible,
      rejected,
    });
  });
  return rankSubtaskCandidateGroups(groups, configuration, subtask);
}

/** Stable identity string for one eligible AgentClass + Provider + Model. */
export function planRoutingCandidateId(identity: PlanRoutingCandidateIdentity): string {
  return `${identity.agentClassRef}\u0000${identity.providerRef}\u0000${identity.modelRef}`;
}

/**
 * Canonical fingerprint of the eligible candidate identity set. Span embeds it
 * in the observation; Kernel recomputes it and falls back on any mismatch so a
 * stale or partial score can never be reused.
 */
export function planRoutingCandidateSetFingerprint(
  identities: readonly PlanRoutingCandidateIdentity[],
): string {
  const canonical = identities
    .map(planRoutingCandidateId)
    .sort((left, right) => left.localeCompare(right));
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/** Fingerprint of the Planner proposal the observation was produced against. */
export function planProposalFingerprint(proposal: {
  task: unknown;
  workGraph: WorkGraphProposal | null;
}): string {
  return createHash('sha256')
    .update(stableJsonStringify({ task: proposal.task, workGraph: proposal.workGraph }))
    .digest('hex');
}

function stableJsonStringify(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJsonStringify).join(',')}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, nested]) => `${JSON.stringify(key)}:${stableJsonStringify(nested)}`)
    .join(',')}}`;
}

/**
 * 按匹配度给候选 AgentClass 排序，让最合适的角色排在绑定列表首位。
 *
 * 排序依据（从高到低）：
 * 1. requiredSkills 覆盖数：Subtask 声明了 requiredSkills 时，携带全部所需
 *    技能的角色排在没携带的前面（技能硬约束已在 filter 阶段生效，这里只区分
 *    超额携带与刚好匹配的差距）。
 * 2. 能力语义匹配数：Subtask 目标命中的路由能力，与角色自述适用场景隐含的
 *    路由能力的交集大小。角色说“做公开网络调研”，目标也在做公开网络调研，
 *    才算职能匹配。
 * 3. 职能用词重合数：角色自述适用场景与子任务标题、目标的词素重合度。
 *    只看适用场景，不看职责长文：职责里的通用词（获取、包括、来源）会让
 *    任何角色都“看起来匹配”。
 * 4. 交接降权：角色自述不承接的场景命中目标能力或用词时排到最后。
 * 5. requiredCapabilities 覆盖数：路由能力覆盖越多，职能匹配度越高。
 * 6. agentClassRef 字典序（稳定 tiebreak）。
 *
 * 纯排序、不淘汰：过滤已在 filter 阶段完成；排序只改变派发优先级。
 */
function rankSubtaskCandidateGroups(
  groups: PlanSubtaskCandidateGroup[],
  configuration: ControlConfigurationView,
  subtask: WorkGraphSubtask,
): PlanSubtaskCandidateGroup[] {
  const requiredSkills = subtask.requiredSkills ?? [];
  const requiredCapabilities = subtask.requiredCapabilities;
  const goalKeywords = goalKeywordsFor(subtask);
  const goalCapabilities = new Set(inferRoutingCapabilitiesFromText([
    subtask.title,
    subtask.goal,
    ...subtask.acceptance.map(item => item.description),
  ].join('\n')));
  const scored = groups.map(group => {
    const agentClass = configuration.agentClasses[group.agentClassRef];
    const skills = agentClass?.skills ?? [];
    const routing = agentClass?.routingCapabilities ?? [];
    const skillCoverage = requiredSkills.filter(skill => skills.some(
      entry => entry.name === skill,
    )).length;
    const capabilityCoverage = requiredCapabilities.filter(
      capability => routing.includes(capability),
    ).length;
    const useCases = agentClass?.primaryUseCases ?? [];
    const useCaseText = useCases.join('\n').toLowerCase();
    const topicOverlap = goalKeywords.filter(keyword => useCaseText.includes(keyword)).length;
    const useCaseCapabilities = new Set(useCases.flatMap(
      useCase => inferRoutingCapabilitiesFromText(useCase),
    ));
    const semanticMatch = [...goalCapabilities].filter(
      capability => useCaseCapabilities.has(capability),
    ).length;
    const avoidUseCases = agentClass?.avoidUseCases ?? [];
    const avoidText = avoidUseCases.join('\n').toLowerCase();
    const handoffOverlap = goalKeywords.filter(keyword => avoidText.includes(keyword)).length;
    const avoidCapabilities = new Set(avoidUseCases.flatMap(
      avoidUseCase => inferRoutingCapabilitiesFromText(avoidUseCase),
    ));
    const handoffMatch = [...goalCapabilities].filter(
      capability => avoidCapabilities.has(capability),
    ).length;
    return {
      group,
      skillCoverage,
      capabilityCoverage,
      topicOverlap,
      semanticMatch,
      handoffOverlap,
      handoffMatch,
    };
  });
  scored.sort((left, right) => (
    right.skillCoverage - left.skillCoverage
    || right.semanticMatch - left.semanticMatch
    || right.topicOverlap - left.topicOverlap
    || left.handoffMatch - right.handoffMatch
    || left.handoffOverlap - right.handoffOverlap
    || right.capabilityCoverage - left.capabilityCoverage
    || left.group.agentClassRef.localeCompare(right.group.agentClassRef)
  ));
  return scored.map(item => item.group);
}

/** 从子任务标题与目标中提取参与职能匹配的词元（中文按 2 字滑窗近似分词，英文按单词）。 */
function goalKeywordsFor(subtask: WorkGraphSubtask): string[] {
  const text = `${subtask.title}\n${subtask.goal}`.toLowerCase();
  const words = text.match(/[a-z][a-z0-9-]{1,}/giu) ?? [];
  const chinese = text.match(/[\u4e00-\u9fa5]{2,6}/gu) ?? [];
  const segments: string[] = [];
  for (const phrase of chinese) {
    for (let size = 2; size <= Math.min(4, phrase.length); size += 1) {
      for (let offset = 0; offset + size <= phrase.length; offset += 1) {
        segments.push(phrase.slice(offset, offset + size));
      }
    }
  }
  return [...new Set([...words.map(word => word.toLowerCase()), ...segments])];
}

/**
 * 按 Planner 声明的偏好顺序重排候选组（ADR-0018: ordered Preferred AgentClass
 * List）。
 *
 * 声明只改顺序、不改资格：不在声明里的授权候选保持原排序拼在尾部，声明里
 * 指向不存在候选的引用被忽略 —— 资格仍由 requiredCapabilities /
 * requiredSkills 在过滤阶段把守，点名不能让不合格的角色获得授权。
 *
 * 未声明（空数组）时原样返回，走能力画像的匹配度排序。
 */
export function applyPreferredAgentClassOrder(
  groups: readonly PlanSubtaskCandidateGroup[],
  preferredAgentClassRefs: readonly string[] | undefined,
): PlanSubtaskCandidateGroup[] {
  const declared = [...new Set(preferredAgentClassRefs ?? [])];
  if (declared.length === 0) return [...groups];
  const byRef = new Map(groups.map(group => [group.agentClassRef, group]));
  const ordered: PlanSubtaskCandidateGroup[] = [];
  const used = new Set<string>();
  for (const ref of declared) {
    const group = byRef.get(ref);
    if (!group || used.has(ref)) continue;
    ordered.push(group);
    used.add(ref);
  }
  for (const group of groups) {
    if (!used.has(group.agentClassRef)) ordered.push(group);
  }
  return ordered;
}
