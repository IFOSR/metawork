function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Canonicalizes representation-only differences at the MetaClaw Planner intake
 * boundary. Submission identity continues to use the unmodified wire payload.
 *
 * `configurationRevision` is a runtime identity fact, not model semantics: the
 * Runtime knows which configuration is active, and the Kernel authorizes bindings
 * against exactly that revision. Asking the model to copy it verbatim produced a
 * deadlock once (an activation id outside the reference grammar, where the
 * proposal schema rejected the only correct value while the validator required
 * it). The authoritative value therefore overwrites whatever the model sent.
 */
/**
 * Scheduling priority is a user/host signal, not model semantics. A Planner that
 * omits it must not fail the whole Turn three times in a row (observed with a
 * fast Manager model); the host defaults to `normal` and the validator stays
 * strict about malformed values the model actually sent.
 */
function normalizeSchedulingPriority(
  plan: Record<string, unknown>,
): Record<string, unknown> {
  const schedulable = plan.action === 'plan_work_graph'
    || (plan.action === 'task_control' && isRecord(plan.task)
      && (plan.task.control === 'resume_task' || plan.task.control === 'recover_blocked'));
  if (!schedulable || !isRecord(plan.task) || plan.task.priority != null) return plan;
  return {
    ...plan,
    task: {
      ...plan.task,
      priority: { level: 'normal', reason: 'Host default: the Planner did not specify priority' },
    },
  };
}

/** Nullable planner fields may be omitted by providers despite the output schema. */
function normalizeNullableClarification(
  plan: Record<string, unknown>,
): Record<string, unknown> {
  if (plan.clarificationQuestion !== undefined) return plan;
  return { ...plan, clarificationQuestion: null };
}

/**
 * Non-no_action proposals may omit `noActionCategory`; normalize missing values
 * to null so executable/control/clarification proposals never fail on a
 * no_action-only field. `no_action` itself is NEVER defaulted: the Manager must
 * explicitly pick one of the closed categories or switch to `plan_work_graph`.
 */
function normalizeNoActionCategory(
  plan: Record<string, unknown>,
): Record<string, unknown> {
  if (plan.noActionCategory !== undefined || plan.action === 'no_action') return plan;
  return { ...plan, noActionCategory: null };
}

const PLAN_SCHEMA_VERSION = 9;
const PLANNER_SOURCE = 'anyfusion-planner';
const WORK_GRAPH_KEY_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;

/**
 * Generates deterministic, schema-compliant mechanical keys (`acc_1`, `item_1`, ...)
 * when the Manager omits them. Semantic fields (description, requiredEvidence,
 * dependencies) stay strictly validated; only omitted mechanical identifiers are
 * defaulted so a missing key does not force a full process restart and cache miss.
 */
function normalizeMechanicalKeyList(
  entries: unknown,
  prefix: string,
): unknown {
  if (!Array.isArray(entries)) return entries;
  let changed = false;
  const used = new Set<string>();
  for (const entry of entries) {
    if (isRecord(entry) && typeof entry.key === 'string' && WORK_GRAPH_KEY_PATTERN.test(entry.key)) {
      used.add(entry.key);
    }
  }
  const next = entries.map((entry, index) => {
    if (!isRecord(entry)) return entry;
    const rawKey = entry.key;
    if (rawKey !== undefined && rawKey !== null && (typeof rawKey !== 'string' || rawKey.trim().length > 0)) {
      return entry;
    }
    let ordinal = index + 1;
    let candidate = `${prefix}_${ordinal}`;
    while (used.has(candidate)) {
      ordinal += 1;
      candidate = `${prefix}_${ordinal}`;
    }
    used.add(candidate);
    changed = true;
    return { ...entry, key: candidate };
  });
  return changed ? next : entries;
}

function normalizeWorkGraphMechanicalKeys(
  workGraph: Record<string, unknown>,
): Record<string, unknown> {
  if (!Array.isArray(workGraph.subtasks)) return workGraph;
  let changed = false;
  const subtasks = workGraph.subtasks.map(subtask => {
    if (!isRecord(subtask)) return subtask;
    const nextAcceptance = normalizeMechanicalKeyList(subtask.acceptance, 'acc');
    let depsChanged = false;
    const nextDependencies = Array.isArray(subtask.dependencies)
      ? subtask.dependencies.map(dependency => {
          if (!isRecord(dependency)) return dependency;
          const nextRequiredItems = normalizeMechanicalKeyList(dependency.requiredItems, 'item');
          if (nextRequiredItems === dependency.requiredItems) return dependency;
          depsChanged = true;
          return { ...dependency, requiredItems: nextRequiredItems };
        })
      : subtask.dependencies;
    if (nextAcceptance === subtask.acceptance && !depsChanged) return subtask;
    changed = true;
    return {
      ...subtask,
      acceptance: nextAcceptance,
      dependencies: nextDependencies,
    };
  });
  return changed ? { ...workGraph, subtasks } : workGraph;
}

/** Nullable top-level fields may be omitted by providers despite the output schema. */
function normalizeNullableAuthorization(
  plan: Record<string, unknown>,
): Record<string, unknown> {
  if (plan.authorizationResolution !== undefined) return plan;
  return { ...plan, authorizationResolution: null };
}

/** Fields the Runtime owns: the model must not be able to get them wrong. */
function normalizeHostOwnedIdentity(
  plan: Record<string, unknown>,
  options: { id?: string },
): Record<string, unknown> {
  return {
    ...plan,
    schemaVersion: PLAN_SCHEMA_VERSION,
    source: PLANNER_SOURCE,
    ...(options.id ? { id: options.id } : {}),
  };
}

function normalizeTaskNullableFields(
  plan: Record<string, unknown>,
): Record<string, unknown> {
  if (!isRecord(plan.task)) return plan;
  const task = plan.task;
  const rawTaskId = task.taskId;
  const needsTaskIdNull = rawTaskId === undefined
    || (typeof rawTaskId === 'string' && rawTaskId.trim().length === 0);
  const needsScopeNull = task.scope === undefined;
  const needsTitleNull = task.title === undefined;
  const needsGoalNull = task.goal === undefined;
  if (!needsTaskIdNull && !needsScopeNull && !needsTitleNull && !needsGoalNull) {
    return plan;
  }
  return {
    ...plan,
    task: {
      ...task,
      ...(needsTaskIdNull ? { taskId: null } : {}),
      ...(needsScopeNull ? { scope: null } : {}),
      ...(needsTitleNull ? { title: null } : {}),
      ...(needsGoalNull ? { goal: null } : {}),
    },
  };
}

/**
 * Providers using `openai-responses` may serialize `workspaceIntent` as a sibling
 * of `proposal` or drop `targetWorkspaceId: null` on an otherwise valid intent.
 * Lift/fill only that nullable field without inventing a missing `workspaceIntent`.
 */
function normalizeWorkspaceIntentNullableFields(
  plan: Record<string, unknown>,
): Record<string, unknown> {
  if (!isRecord(plan.workspaceIntent)) return plan;
  if (plan.workspaceIntent.targetWorkspaceId !== undefined) return plan;
  return {
    ...plan,
    workspaceIntent: {
      ...plan.workspaceIntent,
      targetWorkspaceId: null,
    },
  };
}

/**
 * 营救放错位置的路由字段。
 *
 * 弱模型常把 `requiredCapabilities` / `requiredSkills` / `preferredAgentClassRefs`
 * 写到 workGraph 层而不是每个子任务里（2026-12-23 真机实测）。这是机械错位，
 * 不是语义错误：模型的意图是让每个子任务都带上这份路由声明。把它们拷进
 * 缺失该字段的子任务（子任务已声明的优先），图层的残留删除。
 *
 * 不做这件事，提案会被结构校验拒绝，修复循环要再花一个慢回合才能修好 ——
 * 对三次机会的修复预算来说太贵。
 */
const GRAPH_LEVEL_ROUTING_FIELDS = [
  'requiredCapabilities',
  'requiredSkills',
  'preferredAgentClassRefs',
] as const;

function normalizeWorkGraphMisplacedRoutingFields(
  workGraph: Record<string, unknown>,
): Record<string, unknown> {
  if (!Array.isArray(workGraph.subtasks)) return workGraph;
  const misplaced = GRAPH_LEVEL_ROUTING_FIELDS.filter(field => Array.isArray(workGraph[field]));
  if (misplaced.length === 0) return workGraph;
  let changed = false;
  const subtasks = workGraph.subtasks.map(subtask => {
    if (!isRecord(subtask)) return subtask;
    const next: Record<string, unknown> = { ...subtask };
    let subtaskChanged = false;
    for (const field of misplaced) {
      if (Array.isArray(next[field])) continue;
      next[field] = [...workGraph[field] as unknown[]];
      subtaskChanged = true;
    }
    if (!subtaskChanged) return subtask;
    changed = true;
    return next;
  });
  if (!changed) return workGraph;
  const nextWorkGraph: Record<string, unknown> = { ...workGraph, subtasks };
  for (const field of misplaced) delete nextWorkGraph[field];
  return nextWorkGraph;
}

/**
 * 给没有声明 `requiredSkills` 的提案补空数组。
 *
 * 该字段是 Planner 工序单契约的一部分，但历史提案不带它。补默认值让旧提案
 * 继续通过结构校验，而不是被当成非法提案拒绝；语义上它等价于「这个工序不
 * 依赖任何 Skill」。
 */
function normalizeWorkGraphRequiredSkills(
  workGraph: Record<string, unknown>,
): Record<string, unknown> {
  if (!Array.isArray(workGraph.subtasks)) return workGraph;
  let changed = false;
  const subtasks = workGraph.subtasks.map(subtask => {
    if (!isRecord(subtask) || Array.isArray(subtask.requiredSkills)) return subtask;
    changed = true;
    return { ...subtask, requiredSkills: [] };
  });
  return changed ? { ...workGraph, subtasks } : workGraph;
}

/**
 * 给没有声明 `preferredAgentClassRefs` 的提案补空数组。
 *
 * 语义等价于「Planner 没有偏好，按能力画像的匹配度排序」。
 */
function normalizeWorkGraphPreferredAgentClassRefs(
  workGraph: Record<string, unknown>,
): Record<string, unknown> {
  if (!Array.isArray(workGraph.subtasks)) return workGraph;
  let changed = false;
  const subtasks = workGraph.subtasks.map(subtask => {
    if (!isRecord(subtask) || Array.isArray(subtask.preferredAgentClassRefs)) return subtask;
    changed = true;
    return { ...subtask, preferredAgentClassRefs: [] };
  });
  return changed ? { ...workGraph, subtasks } : workGraph;
}

export function normalizePlanningAgentPlanInput(
  value: unknown,
  options: { configurationRevision?: string | null; id?: string } = {},
): unknown {
  const revision = typeof options.configurationRevision === 'string'
    && options.configurationRevision.trim().length > 0
    ? options.configurationRevision.trim()
    : undefined;
  if (!isRecord(value)) return value;
  const hostOwned = normalizeHostOwnedIdentity(value, options);
  const normalized = normalizeTaskNullableFields(hostOwned);
  const withNullableClarification = normalizeNullableClarification(normalized);
  const withNoActionCategory = normalizeNoActionCategory(withNullableClarification);
  const withNullableAuthorization = normalizeNullableAuthorization(withNoActionCategory);
  const withWorkspaceIntent = normalizeWorkspaceIntentNullableFields(withNullableAuthorization);
  const withPriority = normalizeSchedulingPriority(withWorkspaceIntent);
  if (!isRecord(withPriority.workGraph)) return withPriority;
  const withKeys = normalizeWorkGraphMechanicalKeys(withPriority.workGraph);
  const withRoutedFields = normalizeWorkGraphMisplacedRoutingFields(withKeys);
  const withSkills = normalizeWorkGraphPreferredAgentClassRefs(normalizeWorkGraphRequiredSkills(withRoutedFields));
  const nextWorkGraph = revision && withSkills.configurationRevision !== revision
    ? { ...withSkills, configurationRevision: revision }
    : withSkills;
  if (nextWorkGraph === withPriority.workGraph) return withPriority;
  return { ...withPriority, workGraph: nextWorkGraph };
}
