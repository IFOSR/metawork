import { z } from 'zod';
import { ROUTING_CAPABILITY_IDS, SKILL_NAME_PATTERN } from '../routing/types.js';
import { isValidFileOutput } from '../work-graph/file-outputs.js';

export const PLANNER_SOURCE = 'anyfusion-planner';

const ACTION_VALUES = [
  'clarification',
  'task_control',
  'plan_work_graph',
  'authorization_resolution',
  'no_action',
] as const;
export const NO_ACTION_CATEGORY_VALUES = [
  'social_or_greeting',
  'preference_or_context_ack',
  'metawork_meta_help',
  'explicit_no_work',
] as const;
const TASK_BINDING_VALUES = ['new', 'reference', 'none'] as const;
const TASK_CONTROL_VALUES = [
  'clear_tasks',
  'status_query',
  'resume_task',
  'recover_blocked',
  'service_start',
  'service_stop',
  'service_restart',
  'abandon_task',
  'none',
] as const;
const RISK_LEVEL_VALUES = ['low', 'medium', 'high'] as const;
const TASK_PRIORITY_VALUES = ['normal', 'high', 'urgent'] as const;
const DELIVERY_KIND_VALUES = ['edit', 'report'] as const;
const WORK_GRAPH_ITEM_TYPE_VALUES = ['text', 'artifact'] as const;
const WORK_GRAPH_KEY = /^[a-z][a-z0-9_-]{0,63}$/;

const TaskSchema = z.object({
  publicProjectDirectory: z.string().min(1).max(500).nullable().optional().describe('Only for an explicitly user-selected existing project: a Workspace-relative directory, never absolute or traversing. Immutable after Task creation.'),
  startServiceAfterPublish: z.boolean().nullable().optional().describe('Set true only when the user explicitly requests implementing AND starting a local service. .metawork-service.json is optional: Executor may provide it for a custom launch contract; otherwise Runtime discovers a supported project launch entry after delivery.'),
  binding: z.enum(TASK_BINDING_VALUES),
  taskId: z.string().nullable(),
  control: z.enum(TASK_CONTROL_VALUES),
  scope: z.string().nullable(),
  title: z.string().nullable(),
  goal: z.string().nullable(),
  includeRecentConversationContext: z.boolean(),
  priority: z.object({
    level: z.enum(TASK_PRIORITY_VALUES),
    reason: z.string(),
  }).strict().nullable(),
}).strict();

const RiskSchema = z.object({
  level: z.enum(RISK_LEVEL_VALUES),
  requiresConfirmation: z.boolean(),
  reasons: z.array(z.string()),
}).strict();

const DescriptionSchema = z.string().trim().min(1).max(500);
const KeySchema = z.string().regex(WORK_GRAPH_KEY);

// Responses structured output accepts anyOf here but rejects the oneOf emitted
// by Zod's discriminatedUnion. Literal kind fields keep the variants exclusive.
const ContextRefSchema = z.union([
  z.object({ kind: z.literal('current_user_input') }).strict(),
  z.object({
    kind: z.literal('interaction'),
    interactionId: z.string().trim().min(1),
    side: z.enum(['user', 'assistant']),
  }).strict(),
  z.object({
    kind: z.literal('attachment'),
    attachmentId: z.string().trim().min(1).max(240),
  }).strict(),
  z.object({
    kind: z.literal('artifact'),
    artifactId: z.string().trim().min(1).max(240),
  }).strict(),
  z.object({ kind: z.literal('task_resource'), locator: z.string().trim().min(1) }).strict(),
  z.object({ kind: z.literal('task_evidence'), evidenceId: z.string().trim().min(1) }).strict(),
  z.object({
    kind: z.literal('memory'),
    memoryId: z.string().trim().min(1).max(240),
    revision: z.string().trim().min(1).max(128),
  }).strict(),
]);

const DependencySchema = z.object({
  fromSubtaskId: z.string().trim().min(1),
  requiredItems: z.array(z.object({
    key: KeySchema,
    type: z.enum(WORK_GRAPH_ITEM_TYPE_VALUES),
    description: DescriptionSchema,
  }).strict()).min(1).max(12),
}).strict();

const AcceptanceSchema = z.object({
  key: KeySchema,
  description: DescriptionSchema,
  requiredEvidence: z.array(z.string().trim().min(1).max(500)).max(4),
}).strict();

const SubtaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  goal: z.string(),
  dependencies: z.array(DependencySchema),
  contextRefs: z.array(ContextRefSchema).max(12),
  requiredCapabilities: z.array(z.enum(ROUTING_CAPABILITY_IDS)).min(1),
  requiredSkills: z.array(z.string().trim().regex(SKILL_NAME_PATTERN)).max(8).default([]).describe(
    'The Skills this subtask MUST use, named exactly as they appear under 可用技能 in an Executor capability manual. Use [] when the subtask needs no Skill. A non-empty list is a hard routing constraint: only an Executor carrying every listed Skill can execute this subtask, and admission fails when none does. Declare a Skill when the subtask must obtain facts or perform a procedure through it; do not declare one merely because the subtask touches the same subject area.',

  ),
  preferredAgentClassRefs: z.array(z.string().min(1).max(64)).max(8).default([]).describe(
    'Your preferred Executor order for this subtask, named exactly as they appear in the Available Executors roster of this turn. The first entry is your first choice; the rest form the fallback chain. Eligibility is still governed by requiredCapabilities and requiredSkills: a listed Executor that is not authorized is skipped, and an unlisted one keeps its place after the listed ones. Use [] when you have no preference — routing then follows the capability match order.',
  ),
  workspaceEffect: z.enum(['read_only', 'write', 'unknown']).optional().describe(
    'Workspace access this node needs. read_only: pure reads, analysis or reports that may share the Workspace with other readers (private scratch writes only). write: exclusive Workspace access - file edits, OR running/terminating a process or service. A command that changes no files still needs write, because it must not run beside other attempts. unknown: exclusive. This does not select Harness tools.',
  ),
  deliveryKind: z.enum(DELIVERY_KIND_VALUES).describe(
    'edit: the subtask primarily delivers workspace/file changes; report: the subtask primarily delivers a report or answer. Both delivery kinds may create ordinary user-space files while executing.',
  ),
  fileOutputs: z.array(z.string().min(1).max(500).refine(isValidFileOutput, 'Use a safe workspace-relative file path or dedicated directory ending in /')).max(100).describe(
    'The files this subtask DELIVERS. Name every concrete deliverable it writes — a generated document, a report file, a spreadsheet, a script. A written document is a file delivery, not an "answer": the empty list is only for work whose entire result is the final message and which produces no file. Use [] for such answers, for external actions, and for code edits without downloadable files. Otherwise list relative file paths, or dedicated output directories ending in /. Never add a report/log file just to prove an action. Every entry must have an existing regular file; temporary files outside these paths are not delivered. An undeclared deliverable is published into the Workspace but never registered as an artifact, so the user cannot preview or download it.',
  ),
  acceptance: z.array(AcceptanceSchema).min(1).max(12),
  riskLevel: z.enum(RISK_LEVEL_VALUES),
}).strict().superRefine((subtask, context) => {
  const requiresImageArtifact = subtask.requiredCapabilities.some(
    capability => capability === 'image-generation' || capability === 'image-editing',
  );
  if (requiresImageArtifact && subtask.deliveryKind !== 'edit') {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['deliveryKind'],
      message: 'image generation and editing require edit delivery with an image artifact',
    });
  }
});

const WorkGraphSchema = z.object({
  schemaVersion: z.literal(7),
  /**
   * Which configuration the graph was planned against. The Runtime overwrites
   * this value with the authoritative revision before validation, so the model
   * never has to reproduce a long activation id; the validator still requires it
   * to equal the active revision exactly.
   */
  configurationRevision: z.string().trim().min(1).max(200),
  reason: z.string(),
  subtasks: z.array(SubtaskSchema).min(1),
}).strict();

const AuthorizationResolutionSchema = z.object({
  requestId: z.string().trim().min(1),
  resolution: z.enum(['approve', 'deny']),
}).strict();

/** §5.4 explicit abandon-and-create: the new plan names the exact old Task to abandon. */
const ConflictResolutionSchema = z.object({
  oldTaskId: z.string().trim().min(1),
}).strict();

/**
 * Planner-owned Workspace intent (2026-10-25 design §4). It is a semantic
 * proposal only: the target Workspace must resolve through the trusted
 * Conversation binding, and every target path stays Workspace-relative.
 */
const WorkspaceIntentSchema = z.object({
  targetWorkspaceId: z.string().trim().min(1).max(240).nullable(),
  targetPaths: z.array(
    // `fileOutputs` may name a dedicated directory prefix ending in `/`; an
    // intent target uses the same Workspace-relative grammar so one declaration
    // covers the other instead of rejecting the directory spelling.
    z.string().trim().min(1).max(500).refine(
      isValidFileOutput,
      'Use Workspace-relative paths without absolute roots, backslashes, empty or traversing segments.',
    ),
  ).max(50),
  operation: z.enum([
    'modify_existing',
    'continue_existing_edit',
    'create_in_target',
    'run_in_target',
    'read_only',
    'ambiguous',
  ]).describe('modify_existing: change an existing target file; continue_existing_edit: keep editing a file this Conversation already changed; create_in_target: add a new file in the target Workspace; run_in_target: run or terminate a command/process/service in the target Workspace (requires at least one subtask with workspaceEffect write); read_only: answer without workspace writes; ambiguous: the side effect needs a user decision.'),
  confidence: z.number().min(0).max(1),
  reason: z.string().trim().min(1).max(1000),
}).strict();

const WorkspaceIntentOutputSchema = WorkspaceIntentSchema;

const PlanFieldsSchema = z.object({
  id: z.string().trim().min(1),
  action: z.enum(ACTION_VALUES),
  confidence: z.number().min(0).max(1),
  reason: z.string(),
  clarificationQuestion: z.string().nullable(),
  noActionCategory: z.enum(NO_ACTION_CATEGORY_VALUES).nullable().describe(
    'Required when action is no_action; must be null for every other action. Closed set only: '
    + 'social_or_greeting (greetings, thanks, farewells, explicit echo/connectivity tests); '
    + 'preference_or_context_ack (user states preferences or context with no question or work requested); '
    + 'metawork_meta_help (questions solely about MetaWork usage, commands, bound workspace, or available roles); '
    + 'explicit_no_work (user explicitly asks to do nothing). '
    + 'Domain Q&A, methodology, frameworks, analysis, research, writing, or deliverables are NEVER no_action — use plan_work_graph.',
  ),
  task: TaskSchema,
  risk: RiskSchema,
  authorizationResolution: AuthorizationResolutionSchema.nullable(),
  conflictResolution: ConflictResolutionSchema.nullable().optional(),
  workGraph: WorkGraphSchema.nullable(),
  source: z.literal(PLANNER_SOURCE),
});

type PlanCoherenceShape = {
  action: z.infer<typeof PlanFieldsSchema>['action'];
  noActionCategory?: z.infer<typeof PlanFieldsSchema>['noActionCategory'];
  clarificationQuestion: string | null;
  workGraph: unknown;
  authorizationResolution: unknown;
  conflictResolution?: unknown;
  task: { taskId: string | null };
  workspaceIntent?: unknown;
};

/** Action/work-graph coherence shared by every supported plan version. */
function applyPlanCoherence(
  plan: PlanCoherenceShape,
  context: z.RefinementCtx,
): void {
  if (plan.action === 'no_action' && plan.noActionCategory == null) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['noActionCategory'],
      message: 'no_action requires a closed noActionCategory (social_or_greeting, preference_or_context_ack, metawork_meta_help, or explicit_no_work); domain Q&A, methodology, frameworks, analysis, research, or deliverables must use plan_work_graph',
    });
  }
  if (plan.action !== 'no_action' && plan.noActionCategory != null) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['noActionCategory'],
      message: 'non-no_action actions require null noActionCategory',
    });
  }
  if (plan.action === 'no_action' && plan.clarificationQuestion !== null) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['clarificationQuestion'],
      message: 'no_action requires null clarificationQuestion',
    });
  }
  if (plan.action === 'no_action' && plan.workspaceIntent != null) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['workspaceIntent'],
      message: 'no_action requires null workspaceIntent',
    });
  }
  if (plan.action === 'plan_work_graph' && plan.workGraph === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['workGraph'], message: 'plan_work_graph requires workGraph' });
  }
  if (plan.action !== 'plan_work_graph' && plan.workGraph !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['workGraph'], message: 'non-work-graph actions require null workGraph' });
  }
  if (plan.action === 'authorization_resolution' && plan.authorizationResolution === null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['authorizationResolution'], message: 'authorization_resolution requires authorizationResolution' });
  }
  if (plan.action !== 'authorization_resolution' && plan.authorizationResolution !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['authorizationResolution'], message: 'non-authorization actions require null authorizationResolution' });
  }
  if (plan.conflictResolution != null && plan.action !== 'plan_work_graph') {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['conflictResolution'], message: 'conflictResolution requires plan_work_graph' });
  }
  if (plan.conflictResolution != null && plan.task.taskId !== null) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ['conflictResolution'], message: 'conflictResolution targets a NEW Task (taskId must be null)' });
  }
}

const PlanShapeV9FieldsSchema = PlanFieldsSchema.extend({
  schemaVersion: z.literal(9),
  workspaceIntent: WorkspaceIntentOutputSchema.nullable(),
});

/** Current contract: schema 9 requires a Workspace intent for executable work. */
const PlanShapeV9Schema = PlanShapeV9FieldsSchema.strict().superRefine((plan, context) => {
  applyPlanCoherence(plan, context);
  if (plan.action === 'plan_work_graph' && plan.workspaceIntent === null) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['workspaceIntent'],
      message: 'plan_work_graph requires workspaceIntent',
    });
  }
});

/**
 * One canonical contract. The former v8/v9 union made every unknown root key
 * fail both members and surfaced only "(root): Invalid input", which the Manager
 * cannot repair. `schemaVersion` is host-owned (see the normalizer) and is
 * overwritten before validation.
 */
export const PlanningAgentPlanSchema = PlanShapeV9Schema;

export const PlanningAgentPlanOutputSchema = PlanShapeV9Schema;

export type PlanningAgentPlanCandidate = z.infer<typeof PlanningAgentPlanSchema>;
