import type { PlannerConfigurationView } from '../configuration/index.js';
import type { WorkspaceIntent } from '../core/workspace-execution.js';
import type { WorkGraphProposal, WorkGraphSubtask } from '../work-graph/index.js';

export type { WorkspaceIntent };

export type PlanningAction =
  | 'clarification'
  | 'task_control'
  | 'plan_work_graph'
  | 'authorization_resolution'
  | 'no_action';

export type NoActionCategory =
  | 'social_or_greeting'
  | 'preference_or_context_ack'
  | 'metawork_meta_help'
  | 'explicit_no_work';

// Planning vocabulary shared across the PlanningAgent path. These string unions
// used to live in the retired core/intent-orchestrator module; they now have
// their home here on the live planning path.
export type IntentRiskLevel = 'low' | 'medium' | 'high';
export type IntentTaskBinding = 'new' | 'reference' | 'none';
export type IntentTaskControl =
  | 'clear_tasks'
  | 'status_query'
  | 'resume_task'
  | 'recover_blocked'
  | 'service_start'
  | 'service_stop'
  | 'service_restart'
  | 'abandon_task'
  | 'none';
export type TaskSemanticPriority = 'normal' | 'high' | 'urgent';

export type SubtaskProposal = WorkGraphSubtask;
export type { WorkGraphProposal };

export interface PlanningAgentPlan {
  id: string;
  /**
   * 9 = the single supported contract, with a validated single-Workspace
   * `workspaceIntent`. Host-owned, so the Runtime overwrites it before parsing.
   */
  schemaVersion: 9;
  action: PlanningAction;
  confidence: number;
  reason: string;
  clarificationQuestion: string | null;
  /**
   * Closed category required when `action === 'no_action'` and null otherwise.
   * Deliberately omits broad buckets (e.g. general Q&A / other) so domain
   * questions and methodology/analysis requests stay on `plan_work_graph`.
   */
  noActionCategory?: NoActionCategory | null;
  task: {
    publicProjectDirectory?: string | null;
    startServiceAfterPublish?: boolean | null;
    binding: IntentTaskBinding;
    taskId: string | null;
    control: IntentTaskControl;
    scope: string | null;
    title: string | null;
    goal: string | null;
    includeRecentConversationContext: boolean;
    priority: {
      level: TaskSemanticPriority;
      reason: string;
    } | null;
  };
  risk: {
    level: IntentRiskLevel;
    requiresConfirmation: boolean;
    reasons: string[];
  };
  authorizationResolution: {
    requestId: string;
    resolution: 'approve' | 'deny';
  } | null;
  conflictResolution?: {
    oldTaskId: string;
  } | null;
  /** Planner-owned Workspace semantics (schema 9). Required for `plan_work_graph`. */
  workspaceIntent?: WorkspaceIntent | null;
  workGraph: WorkGraphProposal | null;
  source: string;
}

/** Planner may use this bounded view to select an opaque attachment resource. */
export interface PlannerAttachmentView {
  attachmentId: string;
  name: string;
  mime: string;
  size: number;
  availability: 'available' | 'unavailable';
}

/** @deprecated Planner no longer receives attachment bytes by default. */
export interface PlannerImageAttachment {
  name: string;
  mimeType: string;
  data: string;
}

export interface PlanningContext {
  signal?: AbortSignal;
  /** Internal model turns have no proposal submitter but still report usage. */
  onUsage?: (event: import('../executor/harness-driver.js').HarnessUsageEvent) => void;
  /** Trusted replan input; never supplied by the model. */
  replan?: { taskId: string; taskEvidenceIds: readonly string[] };
  userInput: string;
  attachments?: PlannerAttachmentView[];
  /** 多模态图片附件；Planner 进程以 RPC images 通道原生消费。 */
  images?: PlannerImageAttachment[];
  request: {
    sessionId: string;
    /** Semantic Conversation owner; distinct from the Planner session identity. */
    conversationId?: string;
    source: string;
  };
  pendingAuthorizationRequest: {
    requestId: string;
    taskId: string;
    capability: string;
    resource: string;
    operation: string;
    reason: string;
  } | null;
  configuration: PlannerConfigurationView;
  timeoutMs: number;
  /** A soft hosted-quota notice; it never prevents the Manager from planning. */
  quotaNotice?: {
    reason: 'hosted_quota_exhausted' | 'usage_missing' | 'unknown_plan';
    usedTokens: string;
    limit: number;
    message: string;
  };
}
