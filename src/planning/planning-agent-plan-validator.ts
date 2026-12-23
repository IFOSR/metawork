import type { PlannerConfigurationView } from '../configuration/index.js';
import { PlanningAgentPlanSchema } from './planning-agent-plan-schema.js';
import type { PlanningAgentPlan, PlanningContext, SubtaskProposal } from './planning-types.js';
import { validateWorkGraph } from '../work-graph/index.js';
import { isSharedReadCandidate, writesWorkspace } from '../work-graph/workspace-effect.js';
import { isValidFileOutput } from '../work-graph/file-outputs.js';

export interface PlanningAgentPlanValidationResult {
  valid: boolean;
  errors: string[];
}

const TASK_PRIORITIES = new Set(['normal', 'high', 'urgent']);

/**
 * Retired Planner contract fields that persisted proposals may still carry.
 *
 * `originalFilePolicy` gated admission on "may the existing target file be
 * replaced?" for the retired in-place execution mode. Every admitted Task now
 * executes in its own Conversation Git Worktree and publishes through the merge
 * queue, so the question no longer describes a real decision: the field was
 * removed from the Planner contract and the admission gate with it. Persisted and
 * in-flight proposals are normalized here so retiring it cannot fail a Turn.
 */
function withoutRetiredWorkspaceIntentFields(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const plan = value as Record<string, unknown>;
  const intent = plan.workspaceIntent;
  if (typeof intent !== 'object' || intent === null || Array.isArray(intent)) return value;
  if (!('originalFilePolicy' in (intent as Record<string, unknown>))) return value;
  const normalized = { ...(intent as Record<string, unknown>) };
  delete normalized.originalFilePolicy;
  return { ...plan, workspaceIntent: normalized };
}

function normalizeNoActionCategoryForValidation(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  const plan = value as Record<string, unknown>;
  if (plan.noActionCategory !== undefined || plan.action === 'no_action') return value;
  return { ...plan, noActionCategory: null };
}

export function validatePlanningAgentPlan(
  value: unknown,
  configuration: PlannerConfigurationView,
  pendingAuthorizationRequest: { requestId: string; taskId: string } | null = null,
  replan?: PlanningContext['replan'],
): PlanningAgentPlanValidationResult {
  const parsed = PlanningAgentPlanSchema.safeParse(
    normalizeNoActionCategoryForValidation(withoutRetiredWorkspaceIntentFields(value)),
  );
  if (!parsed.success) {
    return {
      valid: false,
      // The canonical strict schema names unknown keys at their actual path.
      // A second field whitelist drifted and falsely told the Manager to remove
      // required workspaceIntent when an unrelated nested graph key was invalid.
      errors: parsed.error.issues
        .map(issue => `${issue.path.join('.') || 'plan'}: ${issue.message}`).sort(),
    };
  }

  const plan = parsed.data as PlanningAgentPlan;
  const errors: string[] = [];
  if (replan) {
    if (plan.action !== 'plan_work_graph' || plan.task.binding !== 'reference'
      || plan.task.taskId !== replan.taskId) {
      errors.push(`Replan must describe remaining work for existing Task ${replan.taskId}`);
    }
    const available = new Set(replan.taskEvidenceIds);
    for (const subtask of plan.workGraph?.subtasks ?? []) {
      for (const ref of subtask.contextRefs) {
        if (ref.kind === 'task_evidence' && !available.has(ref.evidenceId)) {
          errors.push(`Unavailable task_evidence ID: ${ref.evidenceId}. Copy an exact evidenceId from Completed evidence; do not shorten or reconstruct it.`);
        }
      }
    }
  }
  validateActionSemantics(plan, errors);
  validateTaskControlScope(plan, errors);
  validateTaskPriority(plan, errors);
  validateAuthorizationResolution(plan, pendingAuthorizationRequest, errors);
  validateWorkspaceIntent(plan, errors);

  if (plan.workGraph) {
    errors.push(...validateWorkGraph(plan.workGraph).map(
      violation => `${violation.code}: ${violation.path}: ${violation.message}`,
    ));
    validateConfigurationRevision(plan.workGraph.configurationRevision, configuration, errors);
    validateRouting(plan.workGraph.subtasks, configuration, errors);
  }

  return { valid: errors.length === 0, errors: errors.sort() };
}

/**
 * A repairable decomposition issue for a multi-question request compressed into
 * one subtask.
 *
 * The Planner owns decomposition, but it only learns that a graph is too thin if
 * the rejection says so: the existing quality warning is trace-only. This is a
 * narrow, evidence-based signal (several independent questions plus a long
 * single-subtask goal), not a style rule; the caller rejects at most once per
 * turn, so a deliberate atomic deliverable still proceeds.
 */
export function collectDecompositionRejections(
  plan: PlanningAgentPlan,
  userInput: string,
): string[] {
  if (plan.action !== 'plan_work_graph' || !plan.workGraph) return [];
  const subtasks = plan.workGraph.subtasks;
  if (subtasks.length !== 1) return [];
  const goal = subtasks[0]?.goal?.trim() ?? '';
  if (goal.length < 300) return [];
  const questions = (userInput.match(/[?？]/gu) ?? []).length;
  const enumerations = (userInput.match(/另外|还有|同时|分别|以及|第[一二三四五六七八九十]|(?:^|\n)\s*\d+[.、)]/gu) ?? []).length;
  if (questions < 3 && enumerations < 3) return [];
  const evidence = questions >= 3 ? `${questions} 个独立问题` : `${enumerations} 个并列要求`;
  return [
    'work_graph_quality: the request contains '
    + `${evidence} but the graph has one subtask. Split the independent research/analysis streams into `
    + 'one subtask per stream and add one synthesis subtask that depends on them (contextRefs carrying the '
    + 'predecessor handoffs); keep a single node only when the work is genuinely one atomic deliverable, '
    + 'and resubmit to confirm that choice.',
  ];
}

/** Non-authoritative Planner feedback used to improve decomposition quality. */
export function collectWorkGraphQualityWarnings(plan: PlanningAgentPlan): string[] {
  if (plan.action !== 'plan_work_graph' || !plan.workGraph) return [];
  const subtasks = plan.workGraph.subtasks;
  const text = `${plan.reason} ${plan.task.title ?? ''} ${plan.task.goal ?? ''}`.toLowerCase();
  const complexitySignal = /(?:研究|分析|实现|开发|验证|测试|报告|并行|分工|拆解|多个|两项|多个交付物|research|implement|analy[sz]|verify|test|parallel|decompose)/u.test(text);
  const warnings: string[] = [];
  if (subtasks.length === 1 && complexitySignal) {
    warnings.push('work_graph_quality: complexity signals are present but the proposal contains one subtask; consider separate research, implementation, or verification handoffs');
  }
  if (subtasks.length > 8) {
    warnings.push('work_graph_quality: proposal contains more than 8 subtasks; keep the graph observable and bounded');
  }
  if (subtasks.length >= 3) {
    const roots = subtasks.filter(subtask => subtask.dependencies.length === 0);
    const hasParallelRoots = roots.length > 1;
    const allSingleChain = roots.length === 1
      && subtasks.every(subtask => subtask === roots[0] || subtask.dependencies.length === 1);
    if (allSingleChain && !text.includes('依赖') && !text.includes('depend')) {
      warnings.push('work_graph_quality: all subtasks form a single chain without an explicit dependency rationale');
    }
    if (hasParallelRoots && subtasks.some(subtask => subtask.dependencies.length > 0
      && subtask.contextRefs.length === 0)) {
      warnings.push('work_graph_quality: dependent subtasks should reference the predecessor handoff in contextRefs');
    }
  }
  return warnings;
}

function validateConfigurationRevision(
  graphRevision: string,
  configuration: PlannerConfigurationView,
  errors: string[],
): void {
  if (configuration.routingCatalog.configurationRevision !== configuration.revisionId) {
    errors.push(
      `Planner configuration view revision ${configuration.revisionId} does not match routing catalog revision ${configuration.routingCatalog.configurationRevision}`,
    );
  }
  if (graphRevision !== configuration.revisionId) {
    errors.push(
      `work graph configurationRevision ${graphRevision} does not match Planner configuration revision ${configuration.revisionId}`,
    );
  }
}

function validateAuthorizationResolution(
  plan: PlanningAgentPlan,
  pending: { requestId: string; taskId: string } | null,
  errors: string[],
): void {
  if (plan.action !== 'authorization_resolution') return;
  if (!pending) {
    errors.push('authorization_resolution requires a pending authorization request');
    return;
  }
  if (plan.authorizationResolution?.requestId !== pending.requestId) {
    errors.push('authorization_resolution requestId must exactly match the pending request');
  }
  if (plan.task.binding !== 'reference' || plan.task.taskId !== pending.taskId) {
    errors.push('authorization_resolution must reference the pending request Task');
  }
}

function validateActionSemantics(plan: PlanningAgentPlan, errors: string[]): void {
  if (plan.action === 'clarification' && !plan.clarificationQuestion?.trim()) {
    errors.push('clarification requires clarificationQuestion');
  }
  if (plan.action === 'task_control' && plan.task.control === 'none') {
    errors.push('task_control requires a control kind');
  }
  if (plan.action === 'no_action') {
    if (!plan.reason.trim()) {
      errors.push('no_action requires a non-empty reason explaining why the turn belongs to noActionCategory');
    }
    if (
      plan.task.binding !== 'none'
      || plan.task.control !== 'none'
      || plan.task.taskId !== null
      || plan.task.title !== null
      || plan.task.goal !== null
    ) {
      errors.push(
        'no_action cannot carry task fields (binding/control must be none; taskId/title/goal must be null); '
        + 'if the request asks for domain Q&A, methodology, analysis frameworks, research, writing, or deliverables, '
        + 'switch to plan_work_graph (use workspaceIntent.operation read_only and deliveryKind report for pure analysis)',
      );
    }
  }
}

/**
 * Planner owns the Workspace semantics; this only rejects a proposal that
 * cannot be authorized mechanically. Ownership, containment and lease checks
 * stay in Kernel admission.
 */
function validateWorkspaceIntent(plan: PlanningAgentPlan, errors: string[]): void {
  const intent = plan.workspaceIntent ?? null;
  if (plan.action === 'plan_work_graph') {
    if (!intent) {
      errors.push('plan_work_graph requires workspaceIntent in PlanningAgentPlan schema 9');
      return;
    }
    if (intent.operation === 'ambiguous') {
      errors.push('an ambiguous Workspace intent cannot authorize plan_work_graph');
    }
    if (intent.operation === 'read_only') {
      const writes = plan.workGraph?.subtasks.some(
        subtask => subtask.workspaceEffect === 'write' || subtask.deliveryKind !== 'report' || (subtask.fileOutputs?.length ?? 0) > 0,
      ) ?? false;
      if (writes) {
        errors.push('a read-only Workspace intent cannot authorize a write Work Graph');
      }
    }
    if (intent.operation !== 'read_only' && intent.targetPaths.length === 0) {
      errors.push('a writing Workspace intent must declare at least one target path');
    }
    // Running or terminating a process claims exclusive Workspace access even
    // when it changes no file. A graph made only of shared readers therefore
    // cannot carry an executing intent; this is repair feedback for the Manager,
    // not a Turn failure (observed 2026-11-11: "stop the service" was rejected
    // in admission because the kill subtask declared workspaceEffect read_only).
    if (intent.operation !== 'read_only' && intent.operation !== 'ambiguous') {
      const subtasks = plan.workGraph?.subtasks ?? [];
      if (subtasks.length > 0 && !subtasks.some(subtask => writesWorkspace(subtask, subtasks))) {
        errors.push(`workspaceIntent.operation ${intent.operation} requires at least one subtask with `
          + "workspaceEffect 'write' (running or terminating a process needs exclusive Workspace access "
          + 'even when it changes no files)');
      }
    }
    for (const path of intent.targetPaths) {
      // A dedicated directory target keeps its trailing `/` so a fileOutput such
      // as `site/` is covered by exactly one contract in both places.
      if (!isValidFileOutput(path)) {
        errors.push(`workspaceIntent.targetPaths must stay Workspace-relative: ${path}`);
      }
    }
    const targetPaths = intent.targetPaths;
    const trimmed = (path: string): string => path.replace(/\/+$/u, '');
    const coveredBy = (output: string, target: string): boolean => {
      const base = trimmed(target);
      const declared = trimmed(output);
      return declared === base || declared.startsWith(`${base}/`);
    };
    for (const output of plan.workGraph?.subtasks.flatMap(subtask => subtask.fileOutputs ?? []) ?? []) {
      if (!isValidFileOutput(output)) {
        errors.push(`subtask.fileOutputs must stay Workspace-relative: ${output}`);
        continue;
      }
      if (!targetPaths.some(target => coveredBy(output, target))) {
        errors.push(`subtask.fileOutputs must be covered by workspaceIntent.targetPaths: ${output}`);
      }
    }
    // Two or more text-only report roots could run side by side, but an
    // undeclared effect silently takes the exclusive lease and serializes them.
    // Require an explicit decision exactly when parallelism is available; a
    // single-node graph gains nothing from the field, so it stays optional there.
    const subtasks = plan.workGraph?.subtasks ?? [];
    const readableRoots = subtasks.filter(subtask => isSharedReadCandidate(subtask, subtasks));
    const undeclaredReaders = readableRoots.length >= 2
      ? readableRoots.filter(subtask => subtask.workspaceEffect === undefined)
      : [];
    if (undeclaredReaders.length > 0) {
      errors.push('these text-only report subtasks must declare workspaceEffect '
        + '(read_only to run beside other readers, write if they edit files or run/terminate processes, '
        + 'unknown if undecidable): '
        + undeclaredReaders.map(subtask => subtask.id).join(', '));
    }
    if (intent.targetWorkspaceId !== null && !/^workspace_[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u.test(intent.targetWorkspaceId)) {
      errors.push('workspaceIntent.targetWorkspaceId must be a supplied Workspace identity');
    }
  }
  if (!intent) return;
  if (intent.operation === 'ambiguous' && plan.action !== 'clarification') {
    errors.push('an ambiguous Workspace intent requires action clarification');
  }
}

function validateTaskControlScope(plan: PlanningAgentPlan, errors: string[]): void {
  if (plan.task.publicProjectDirectory && (plan.task.binding !== 'new' || plan.task.publicProjectDirectory.startsWith('/')
    || plan.task.publicProjectDirectory.includes('\\') || plan.task.publicProjectDirectory.split('/').some(part => !part || part === '.' || part === '..'))) {
    errors.push('publicProjectDirectory requires an explicitly selected Workspace-relative project on a new Task');
  }
  if (plan.task.startServiceAfterPublish && (plan.action !== 'plan_work_graph' || plan.task.binding !== 'new')) errors.push('startServiceAfterPublish requires a new implementation Task');
  if (plan.action !== 'task_control') return;
  if (plan.task.control.startsWith('service_')) {
    if (plan.task.binding !== 'reference' || !plan.task.taskId) errors.push('service control requires an exact reference Task');
    if (plan.task.control === 'service_start' ? plan.task.scope !== null : !/^[a-zA-Z0-9_-]{1,100}$/u.test(plan.task.scope ?? '')) errors.push('service_start requires null scope; stop/restart require the exact serviceId');
  }
  if (plan.task.control === 'status_query' && !['dashboard', 'blocked', 'running'].includes(plan.task.scope ?? '')) {
    errors.push('status_query requires scope dashboard, blocked, or running');
  }
  if (plan.task.control === 'clear_tasks' && !['all', 'parked', 'blocked'].includes(plan.task.scope ?? '')) {
    errors.push('clear_tasks requires scope all, parked, or blocked');
  }
  if (
    (plan.task.control === 'resume_task'
      || plan.task.control === 'recover_blocked'
      || plan.task.control === 'abandon_task')
    && plan.task.scope !== null
  ) {
    errors.push(`${plan.task.control} requires scope null`);
  }
  if (plan.task.control === 'abandon_task' && plan.task.taskId === null) {
    errors.push('abandon_task requires the exact old Task id (taskId)');
  }
}

function validateTaskPriority(plan: PlanningAgentPlan, errors: string[]): void {
  const schedulable = plan.action === 'plan_work_graph'
    || (plan.action === 'task_control'
      && (plan.task.control === 'resume_task' || plan.task.control === 'recover_blocked'));
  const priority = plan.task.priority;
  if (!schedulable) {
    if (priority !== null) errors.push('task.priority must be null for non-schedulable actions');
    return;
  }
  if (!priority || !TASK_PRIORITIES.has(priority.level) || !priority.reason.trim()) {
    errors.push('schedulable actions require task.priority with valid level and non-empty reason');
  }
}

function validateRouting(
  subtasks: SubtaskProposal[],
  configuration: PlannerConfigurationView,
  errors: string[],
): void {
  const catalog = configuration.routingCatalog;
  const capabilityIds = new Set(catalog.capabilities.map(capability => capability.id));

  for (const subtask of subtasks) {
    collectDuplicateErrors(
      subtask.id,
      'Routing Capability',
      subtask.requiredCapabilities,
      errors,
    );
    if (subtask.requiredCapabilities.length === 0) {
      errors.push(`subtask ${subtask.id} requires at least one Routing Capability`);
    }
    const unknownCapabilities = subtask.requiredCapabilities.filter(capability => !capabilityIds.has(capability));
    for (const capability of unknownCapabilities) {
      errors.push(`subtask ${subtask.id} references unknown Routing Capability: ${capability}`);
    }

    const required = new Set(subtask.requiredCapabilities);
    const eligible = catalog.agentClasses.filter(
      agentClass => [...required].every(capability =>
        agentClass.routingCapabilities.includes(capability)),
    );

    if (required.size > 0 && unknownCapabilities.length === 0 && eligible.length === 0) {
      errors.push(`no_capable_agent_class: subtask ${subtask.id} must be split at a Routing Capability handoff`);
    }

    // Skill-aware routing: a required skill must exist in the catalog, and at
    // least one Executor must carry every required skill. Otherwise the
    // Subtask could never be dispatched. validateRequiredSkills() below owns
    // the same rule over the whole proposal.
  }
  validateRequiredSkills(subtasks, configuration, errors);
  validatePreferredAgentClassRefs(subtasks, configuration, errors);
}

/**
 * 校验工序声明的必需 Skill。
 *
 * 声明即约束：准入期只有携带全部所需 Skill 的 Executor 才能承接该工序，所以
 * 声明一个没人会的 Skill 必须在准入前就被拒绝，否则工序会落到一个根本拿不到
 * 该能力的 Executor 上。
 *
 * 「名字不存在」与「存在但无人携带」在修正动作上相同（换个名字或去掉声明），
 * 因此合成一条错误。
 */
function validateRequiredSkills(
  subtasks: SubtaskProposal[],
  configuration: PlannerConfigurationView,
  errors: string[],
): void {
  const catalog = configuration.routingCatalog;

  for (const subtask of subtasks) {
    const required = subtask.requiredSkills ?? [];
    if (required.length === 0) continue;
    collectDuplicateErrors(subtask.id, 'Skill', required, errors);
    const eligible = catalog.agentClasses.filter(agentClass => required.every(skill =>
      (agentClass.skills ?? []).some(entry => entry.name === skill)));
    if (eligible.length === 0) {
      errors.push(`no_skill_capable_agent_class: subtask ${subtask.id} requires Skill ${required.join(', ')} but no enabled Executor carries it`);
    }
  }
}

/**
 * Planner 声明的偏好顺序必须指向目录里真实存在的启用 Executor。
 *
 * 指向未知角色是模型填错引用，与未知 Skill 同类：作为可修复错误反馈给
 * Planner 在同一回合修一次，而不是让整轮失败。偏好只改顺序、不改资格，
 * 所以这里不做资格判断 —— 资格在准入的候选过滤里。
 */
function validatePreferredAgentClassRefs(
  subtasks: SubtaskProposal[],
  configuration: PlannerConfigurationView,
  errors: string[],
): void {
  const catalog = configuration.routingCatalog;
  const knownRefs = new Set(catalog.agentClasses.map(agentClass => agentClass.id));

  for (const subtask of subtasks) {
    const preferred = subtask.preferredAgentClassRefs ?? [];
    if (preferred.length === 0) continue;
    collectDuplicateErrors(subtask.id, 'preferred AgentClass ref', preferred, errors);
    for (const ref of preferred) {
      if (!knownRefs.has(ref)) {
        errors.push(`subtask ${subtask.id} references unknown AgentClass in preferredAgentClassRefs: ${ref}`);
      }
    }
  }
}

function collectDuplicateErrors(
  subtaskId: string,
  label: string,
  values: readonly string[],
  errors: string[],
): void {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) errors.push(`subtask ${subtaskId} contains duplicate ${label}: ${value}`);
    seen.add(value);
  }
}
