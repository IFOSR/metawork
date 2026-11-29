import { verifyInteractionContent } from '../storage/conversation-content-references.js';
import Database from 'better-sqlite3';
import { lstatSync, readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { dirname, join } from 'path';
import { buildPlannerRoutingCatalog } from '../routing/configuration-catalog.js';
import type {
  ConfigurationRoutingCatalog,
} from '../routing/types.js';
import type { PlannerExecutorCapabilityManual } from '../configuration/types.js';
import type { PlannerAttachmentView } from './planning-types.js';
import { resolvePreviewKind } from '../delivery/user-artifact-types.js';
import { FileConfigurationRepository } from '../configuration/file-configuration-repository.js';
import { buildPlannerConfigurationView } from '../configuration/projections.js';
import { resolveMetaWorkPaths } from '../installation/paths.js';
import { truncateText } from '../utils/truncate-text.js';
import { hashContent } from '../storage/task-artifact-repo.js';

const MAX_RESULTS = 20;

/**
 * The persisted Task conclusion reason, bounded for a Planner fact projection.
 */
function taskStateReason(stateDetailJson: unknown): { code: string; message: string } | null {
  const detail = typeof stateDetailJson === 'string'
    ? safeJson<Record<string, unknown>>(stateDetailJson, {})
    : {};
  const reason = detail.reason && typeof detail.reason === 'object'
    ? detail.reason as Record<string, unknown>
    : null;
  const code = typeof reason?.code === 'string' ? reason.code.trim() : '';
  const message = typeof reason?.message === 'string' ? reason.message.trim() : '';
  // `none` is the absence of a reason (a healthy Task), not a diagnosis. A
  // running or succeeded Task must never be projected as a failure.
  if (!code || code === 'none') return null;
  return { code, message: truncateText(message, 600) };
}

const DEFAULT_RESULTS = 10;
/**
 * The current six persisted Task states (task-state.ts). Older enum values are
 * historical data, never a valid filter: an unknown filter is rejected instead of
 * silently widening the query.
 */
const TASK_STATUSES = ['queued', 'running', 'needs_action', 'succeeded', 'failed', 'cancelled'] as const;

export class PlannerDataReader {
  constructor(
    private readonly db: Database.Database,
    private readonly sessionId: string,
    private readonly getRoutingCatalog: () => ConfigurationRoutingCatalog,
    private readonly conversationId = sessionId,
    private readonly getExecutorCapabilityManuals: () => readonly PlannerExecutorCapabilityManual[] = () => [],
    private readonly accountId = 'local-default',
    private readonly attachments: readonly PlannerAttachmentView[] = [],
  ) {}

  searchTasks(input: { query?: string; statuses?: string[]; limit?: number }) {
    const limit = boundedLimit(input.limit);
    const requested = (input.statuses ?? []).map(status => status.trim().toLowerCase()).filter(Boolean);
    const unknown = requested.filter(status => !TASK_STATUSES.includes(status as typeof TASK_STATUSES[number]));
    if (unknown.length > 0) {
      return {
        count: 0,
        tasks: [],
        invalidStatuses: [...new Set(unknown)],
        allowedStatuses: [...TASK_STATUSES],
      };
    }
    const statuses = [...new Set(requested)];
    const clauses: string[] = [];
    const params: unknown[] = [];
    if (input.query?.trim()) {
      clauses.push("LOWER(title || ' ' || COALESCE(goal, '') || ' ' || COALESCE(summary, '')) LIKE ?");
      params.push(`%${input.query.trim().toLowerCase()}%`);
    }
    if (statuses.length > 0) {
      clauses.push(`status IN (${statuses.map(() => '?').join(', ')})`);
      params.push(...statuses);
    }
    clauses.push('conversation_id = ?');
    params.push(this.conversationId);
    // The account is the isolation boundary; a Conversation id alone is not.
    clauses.push('account_id = ?');
    params.push(this.accountId);
    params.push(limit);
    const rows = this.db.prepare(`
      SELECT id, title, status, summary, priority_json, state_detail_json, updated_at
      FROM tasks
      ${clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''}
      ORDER BY updated_at DESC
      LIMIT ?
    `).all(...params) as Array<Record<string, unknown>>;
    return {
      count: rows.length,
      tasks: rows.map(row => {
        const reason = taskStateReason(row.state_detail_json);
        return {
          id: row.id,
          title: truncateText(String(row.title ?? ''), 160),
          status: row.status,
          summary: truncateText(String(row.summary ?? ''), 320),
          ...(reason ? { reason } : {}),
          priority: sanitizePriority(row.priority_json),
          updatedAt: row.updated_at,
        };
      }),
    };
  }

  getTaskContext(taskId: string) {
    const row = this.db.prepare(`
      SELECT id, title, goal, status, summary, snapshot_json, resources_json,
             artifacts_json, dependencies_json, priority_json, state_detail_json,
             last_scheduling_reason, last_interruption_reason, interruption_count,
             created_at, updated_at
      FROM tasks WHERE id = ? AND conversation_id = ? AND account_id = ?
    `).get(taskId, this.conversationId, this.accountId) as Record<string, unknown> | undefined;
    if (!row) return { found: false, taskId };
    const snapshots = safeJson<Array<Record<string, unknown>>>(row.snapshot_json, []);
    const dependencies = safeJson<Array<Record<string, unknown>>>(row.dependencies_json, []);
    const latest = snapshots.at(-1) ?? null;
    return {
      found: true,
      task: {
        id: row.id,
        title: truncateText(String(row.title ?? ''), 200),
        goal: truncateText(String(row.goal ?? ''), 800),
        status: row.status,
        summary: truncateText(String(row.summary ?? ''), 800),
        priority: sanitizePriority(row.priority_json),
        latestSnapshot: latest ? sanitizeSnapshot(latest) : null,
        blockers: dependencies
          .filter(item => item.status === 'waiting')
          .slice(0, MAX_RESULTS)
          .map(item => ({ taskId: item.taskId, description: truncateText(String(item.description ?? ''), 320) })),
        resources: safeJson<unknown[]>(row.resources_json, []).slice(0, MAX_RESULTS).map(value => truncateText(String(value), 240)),
        artifacts: safeJson<unknown[]>(row.artifacts_json, []).slice(0, MAX_RESULTS).map(value => truncateText(String(value), 240)),
        lastSchedulingReason: truncateText(String(row.last_scheduling_reason ?? ''), 320),
        lastInterruptionReason: truncateText(String(row.last_interruption_reason ?? ''), 320),
        interruptionCount: row.interruption_count,
        // The real diagnosis a follow-up turn must work from (2026-10-27
        // realignment §5.3): the Task conclusion reason, the latest normalized
        // operation results and the last failed Attempt.
        failure: this.taskFailureDiagnosis(taskId, row.state_detail_json),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
    };
  }

  /**
   * Bounded, secret-free failure facts for one Task.
   *
   * A user who re-requests the same goal must not have to guess what went wrong:
   * the Planner reads these facts and plans the fix from the real error instead
   * of repeating a failing command.
   */
  private taskFailureDiagnosis(taskId: string, stateDetailJson: unknown): {
    reason: { code: string; message: string } | null;
    operations: Array<{ kind: string; outcome: string; reasonCode: string | null; message: string }>;
    lastFailedAttempt: {
      attemptId: string;
      attemptKind: string;
      terminalState: string;
      failureCode: string | null;
      failureSummary: string;
    } | null;
  } | null {
    const reason = taskStateReason(stateDetailJson);
    const operations = (this.db.prepare(`
      SELECT o.operation_kind, o.outcome, o.reason_code, o.message, o.updated_at
      FROM task_operation_results o
      INNER JOIN tasks t ON t.id = o.task_id
      WHERE o.task_id = ? AND o.outcome <> 'success' AND t.account_id = ?
      ORDER BY o.updated_at DESC
      LIMIT 4
    `).all(taskId, this.accountId) as Array<Record<string, unknown>>).map(operation => ({
      kind: String(operation.operation_kind ?? ''),
      outcome: String(operation.outcome ?? ''),
      reasonCode: operation.reason_code ? String(operation.reason_code) : null,
      message: truncateText(String(operation.message ?? ''), 400),
    }));
    // Only real execution failures. `uncertified_result` means the safe result
    // awaits a user decision, and a contract failure is its own terminal state.
    const attempt = this.db.prepare(`
      SELECT r.attempt_id, r.attempt_kind, r.terminal_state, r.error_code, r.error_detail, r.failure_json
      FROM executor_attempt_receipts r
      INNER JOIN tasks t ON t.id = r.task_id
      WHERE r.task_id = ? AND t.account_id = ?
        AND r.terminal_state IN ('executor_failed', 'heartbeat_lost', 'contract_blocked')
      ORDER BY r.completed_at DESC
      LIMIT 1
    `).get(taskId, this.accountId) as Record<string, unknown> | undefined;
    const failure = typeof attempt?.failure_json === 'string'
      ? safeJson<Record<string, unknown>>(attempt.failure_json, {})
      : {};
    const lastFailedAttempt = attempt ? {
      attemptId: String(attempt.attempt_id),
      attemptKind: String(attempt.attempt_kind ?? 'primary'),
      terminalState: String(attempt.terminal_state ?? ''),
      failureCode: typeof failure.code === 'string'
        ? failure.code
        : attempt.error_code ? String(attempt.error_code) : null,
      failureSummary: truncateText(
        typeof failure.summary === 'string'
          ? failure.summary
          : String(attempt.error_detail ?? ''),
        600,
      ),
    } : null;
    if (!reason && operations.length === 0 && !lastFailedAttempt) return null;
    return { reason, operations, lastFailedAttempt };
  }

  getCurrentSessionContext(limit?: number) {
    const bounded = boundedLimit(limit);
    const interactions = this.db.prepare(`
      SELECT id, task_id, user_input, system_output, executor_used, created_at
      FROM interaction_contents WHERE session_id = ?
      ORDER BY created_at DESC LIMIT ?
    `).all(this.sessionId, bounded) as Array<Record<string, unknown>>;
    // Plan admission is owner-recorded now: proposals plus the applied outcome,
    // never a Kernel decision.
    const hasOwnerFacts = Boolean(this.db.prepare(
      "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'task_plan_proposals'",
    ).get());
    const decisions = hasOwnerFacts
      ? this.db.prepare(`
        SELECT p.proposal_id, p.request_json, p.delivery, p.created_at,
               r.status AS result_status, r.task_id, r.reason AS result_reason,
               r.applied_at
        FROM task_plan_proposals p
        LEFT JOIN task_plan_admission_results r ON r.proposal_id = p.proposal_id
        WHERE json_extract(p.request_json, '$.sessionId') = ?
        ORDER BY p.created_at DESC LIMIT ?
      `).all(this.sessionId, Math.min(5, bounded)) as Array<Record<string, unknown>>
      : [];
    const recentPlanningDecisions = decisions
      .sort((left, right) => String(left.created_at).localeCompare(String(right.created_at)))
      .slice(-Math.min(5, bounded));
    const artifacts = this.db.prepare(`
      SELECT a.artifact_id, a.task_id, a.subtask_id, a.display_name,
             a.relative_path, a.media_type, a.preview_kind, a.content_hash,
             a.byte_length, a.status, a.published_path, a.created_at,
             t.conversation_id, t.workspace_id
      FROM task_artifacts a
      JOIN tasks t ON t.id = a.task_id
      WHERE t.conversation_id = ? AND a.account_id = ?
      ORDER BY a.created_at DESC, a.artifact_id DESC
      LIMIT ?
    `).all(this.conversationId, this.accountId, bounded) as Array<Record<string, unknown>>;
    const artifactFacts = artifacts.reverse().map(row => ({
      artifactId: String(row.artifact_id),
      taskId: String(row.task_id),
      subtaskId: row.subtask_id ? String(row.subtask_id) : null,
      displayName: truncateText(String(row.display_name ?? ''), 240),
      relativePath: truncateText(String(row.relative_path ?? ''), 320),
      mediaType: String(row.media_type ?? 'application/octet-stream'),
      previewKind: resolvePreviewKind(
        String(row.preview_kind ?? 'unsupported'),
        String(row.media_type ?? 'application/octet-stream'),
      ),
      contentHash: String(row.content_hash ?? ''),
      byteLength: Number(row.byte_length ?? 0),
      availability: row.status === 'published'
        && isMaterializableArtifact(
          String(row.published_path ?? ''),
          String(row.content_hash ?? ''),
        )
        ? 'available'
        : 'unavailable',
      sourceLabel: 'Executor result artifact',
      workspaceId: row.workspace_id ? String(row.workspace_id) : null,
      createdAt: row.created_at,
    }));
    const artifactIdsByTask = new Map<string, string[]>();
    for (const artifact of artifactFacts) {
      const ids = artifactIdsByTask.get(artifact.taskId) ?? [];
      ids.push(artifact.artifactId);
      artifactIdsByTask.set(artifact.taskId, ids);
    }
    const executorResults = interactions
      .filter(row => row.executor_used && String(row.system_output ?? '').trim())
      .reverse()
      .map(row => ({
        resultId: String(row.id),
        taskId: row.task_id ? String(row.task_id) : null,
        summary: truncateText(String(row.system_output ?? ''), 500),
        contentHash: null,
        createdAt: row.created_at,
        artifactIds: row.task_id ? (artifactIdsByTask.get(String(row.task_id)) ?? []) : [],
      }));
    return {
      sessionId: this.sessionId,
      interactions: interactions.reverse().map(row => verifyInteractionContent<Record<string, unknown> & { id: unknown }>(this.db, { ...row, id: row.id })).map(row => ({
        interactionId: row.id,
        taskId: row.task_id,
        userInput: truncateText(String(row.user_input ?? ''), 500),
        systemOutput: truncateText(String(row.system_output ?? ''), 500),
        executorUsed: row.executor_used,
        createdAt: row.created_at,
      })),
      recentPlanningDecisions: recentPlanningDecisions.map(row => {
        const request = safeJson<Record<string, unknown>>(String(row.request_json ?? '{}'), {});
        const plan = isRecord(request.proposal) ? request.proposal : {};
        const task = isRecord(plan.task) ? plan.task : {};
        const risk = isRecord(plan.risk) ? plan.risk : {};
        const status = typeof row.result_status === 'string' ? row.result_status : null;
        return {
          id: row.proposal_id,
          taskId: row.task_id ?? request.taskId ?? null,
          requestText: truncateText(String(request.requestText ?? ''), 500),
          action: plan.action,
          control: task.control,
          targetTaskId: task.taskId,
          clarificationQuestion: truncateText(String(plan.clarificationQuestion ?? ''), 500) || null,
          outcome: status ? 'applied' : 'issued',
          kernelAction: planAdmissionActionFor(status),
          riskRequiresConfirmation: risk.requiresConfirmation === true,
          reason: truncateText(String(row.result_reason ?? ''), 320),
          createdAt: row.created_at,
        };
      }),
      artifacts: artifactFacts,
      executorResults,
    };
  }

  getSessionInteraction(input: { interactionId: string; side: 'user' | 'assistant' }) {
    const row = this.db.prepare(`
      SELECT id, task_id, user_input, system_output, executor_used, created_at
      FROM interaction_contents WHERE id = ? AND session_id = ?
    `).get(input.interactionId, this.sessionId) as Record<string, unknown> | undefined;
    if (!row) return { found: false, interactionId: input.interactionId };
    const verified = verifyInteractionContent<Record<string, unknown> & { id: unknown }>(this.db, { ...row, id: row.id });
    const content = input.side === 'user' ? verified.user_input : verified.system_output;
    return {
      found: true,
      interactionId: row.id,
      taskId: row.task_id,
      side: input.side,
      content: truncateText(String(content ?? ''), 4_000),
      truncated: String(content ?? '').length > 4_000,
      executorUsed: row.executor_used,
      createdAt: row.created_at,
    };
  }

  getRuntimeState() {
    const focus = this.db.prepare('SELECT * FROM session_state WHERE id = ?').get('global') as Record<string, unknown> | undefined;
    const focusTask = focus?.last_focused_task_id
      ? this.db.prepare(`
          SELECT id FROM tasks WHERE id = ? AND conversation_id = ?
        `).get(focus.last_focused_task_id, this.conversationId) as { id: string } | undefined
      : undefined;
    const completedTask = focus?.last_completed_task_id
      ? this.db.prepare(`
          SELECT id FROM tasks WHERE id = ? AND conversation_id = ?
        `).get(focus.last_completed_task_id, this.conversationId) as { id: string } | undefined
      : undefined;
    const taskCounts = this.db.prepare(
      'SELECT status, COUNT(*) AS count FROM tasks WHERE conversation_id = ? GROUP BY status',
    ).all(this.conversationId) as Array<Record<string, unknown>>;
    const activeTasks = this.db.prepare(`
      SELECT id, title, status, updated_at FROM tasks
      WHERE conversation_id = ? AND status IN ('queued', 'running', 'needs_action')
      ORDER BY updated_at DESC LIMIT ?
    `).all(this.conversationId, MAX_RESULTS) as Array<Record<string, unknown>>;
    return {
      focus: focus ? {
        taskId: focusTask?.id ?? null,
        lastCompletedTaskId: completedTask?.id ?? null,
        updatedAt: focus.updated_at,
      } : null,
      taskCounts: Object.fromEntries(taskCounts.map(row => [String(row.status), Number(row.count)])),
      activeTasks: activeTasks.map(row => ({
        id: row.id,
        title: truncateText(String(row.title ?? ''), 160),
        status: row.status,
        updatedAt: row.updated_at,
      })),
    };
  }

  listExecutorStatus() {
    const rows = this.db.prepare(`
      SELECT a.name, s.class_health, s.recent_attempts_json,
             s.recent_recovery_checks_json, s.updated_at
      FROM agent_classes a
      LEFT JOIN executor_status s ON s.agent_class_name = a.name
      WHERE a.kind = 'executor'
      ORDER BY a.name ASC
    `).all() as Array<Record<string, unknown>>;
    return {
      count: rows.length,
      executorStatuses: rows.map(row => ({
        agentClassName: String(row.name),
        classHealth: typeof row.class_health === 'string' ? row.class_health : 'unverified',
        recentAttempts: safeJson(row.recent_attempts_json, []).slice(0, 3),
        recentRecoveryChecks: safeJson(row.recent_recovery_checks_json, []).slice(0, 3),
        updatedAt: typeof row.updated_at === 'string' ? row.updated_at : null,
      })),
    };
  }

  getPlanningContext() {
    const pending = this.db.prepare(`
      SELECT p.id, p.task_id, p.capability, p.resource_text, p.operation, p.reason, p.created_at
      FROM permission_requests p
      INNER JOIN tasks t ON t.id = p.task_id
      WHERE p.status IN ('pending', 'escalated') AND t.conversation_id = ?
      ORDER BY p.created_at ASC
      LIMIT 1
    `).get(this.conversationId) as Record<string, unknown> | undefined;
    return {
      sessionId: this.sessionId,
      attachments: this.attachments.map(attachment => ({
        attachmentId: attachment.attachmentId,
        name: truncateText(attachment.name, 240),
        mime: attachment.mime,
        size: attachment.size,
        availability: attachment.availability,
      })),
      pendingAuthorizationRequest: pending ? {
        requestId: pending.id,
        taskId: pending.task_id,
        capability: pending.capability,
        resource: pending.resource_text,
        operation: pending.operation,
        reason: truncateText(String(pending.reason ?? ''), 1_000),
        createdAt: pending.created_at,
      } : null,
      routingCatalog: this.getRoutingCatalog(),
      executorCapabilityManuals: projectCapabilityManuals(this.getExecutorCapabilityManuals()),
    };
  }

  /**
   * Long-term memory candidates for this conversation.
   *
   * The Planner process tree may not reach the memory engine directly, so the
   * Server projects the recall result into the account database. The Planner
   * reads a bounded preview and references an asset by `memoryId`; the body is
   * materialized later as execution evidence.
   */
  /** Durable runtime gate: the Planner never trusts a local binding alone. */
  private memoryRuntimeGate(): { available: boolean; mode: string; reason: string | null } {
    const row = this.db.prepare(`
      SELECT mode, detail FROM memory_runtime_state WHERE account_id = ?
    `).get(this.accountId) as { mode: string; detail: string | null } | undefined;
    if (!row) {
      // No runtime has recorded a state yet: the capability is not open.
      return { available: false, mode: 'disabled', reason: 'memory_runtime_unavailable' };
    }
    return {
      available: row.mode === 'enabled',
      mode: row.mode,
      reason: row.detail ?? `memory_${row.mode.replace(/-/gu, '_')}`,
    };
  }

  searchMemory(input: { query?: string; limit?: number }) {
    const limit = boundedLimit(input.limit);
    const gate = this.memoryRuntimeGate();
    if (!gate.available) {
      // Disabled, needs-model and degraded runtimes own no candidates. Return a
      // structured unavailable answer instead of an empty "no memory" result.
      return {
        count: 0,
        items: [],
        degraded: true,
        degradedReason: truncateText(gate.reason ?? gate.mode, 300),
        advice: '长期记忆暂不可用；请基于当前请求规划，并在回复中说明未能参考历史记忆。',
      };
    }
    // Only assets the user still allows: a memory disabled after the recall was
    // projected must not be offered to the Planner, or it would pick a reference
    // the Runtime then rejects (review P2-3).
    const rows = this.db.prepare(`
      SELECT c.memory_id, c.type, c.preview, c.score, c.created_at, c.revision, b.source
      FROM memory_recall_candidates c
      INNER JOIN memory_bindings b
        ON b.memory_id = c.memory_id AND b.account_id = c.account_id
      WHERE c.account_id = ? AND c.conversation_id = ? AND b.enabled = 1
        AND c.layer = 'l1'
      ORDER BY c.score DESC, c.created_at ASC
      LIMIT ?
    `).all(this.accountId, this.conversationId, limit) as Array<Record<string, unknown>>;
    const query = input.query?.trim().toLowerCase() ?? '';
    const items = rows
      .map(row => ({
        memoryId: String(row.memory_id),
        revision: String(row.revision ?? ''),
        type: String(row.type),
        preview: truncateText(String(row.preview ?? ''), 400),
        score: Number(row.score ?? 0),
        source: String(row.source ?? 'conversation'),
        createdAt: String(row.created_at ?? ''),
      }))
      .filter(item => !query
        || item.preview.toLowerCase().includes(query)
        || item.type.toLowerCase().includes(query));
    const degraded = this.db.prepare(`SELECT degraded, reason FROM memory_recall_state
      WHERE account_id = ? AND conversation_id = ?`)
      .get(this.accountId, this.conversationId) as { degraded: number; reason: string | null } | undefined;
    const isDegraded = (degraded?.degraded ?? 0) === 1;
    // Design §6.1/§6.6: distinguish "no matching memory" from "the memory engine
    // is unavailable", so the Planner can say so instead of silently planning
    // without memory.
    return {
      count: items.length,
      items,
      degraded: isDegraded,
      ...(isDegraded
        ? {
          degradedReason: truncateText(degraded?.reason ?? 'memory engine unavailable', 300),
          advice: '长期记忆暂不可用；请基于当前请求规划，并在回复中说明未能参考历史记忆。',
        }
        : {}),
    };
  }

  getMemoryContext(input: { limit?: number; query?: string } = {}) {
    const gate = this.memoryRuntimeGate();
    if (!gate.available) {
      return {
        layers: Object.fromEntries(['l1', 'l2', 'l3'].map(layer => [layer, {
          status: 'degraded', items: [], reason: truncateText(gate.reason ?? gate.mode, 300),
          durationMs: 0, candidateCount: 0,
        }])),
        degraded: true,
        advice: '长期记忆暂不可用；请基于当前请求规划，并在回复中说明未能参考历史记忆。',
      };
    }
    const bounded = boundedLimit(input.limit);
    const layerStates = this.db.prepare(`
      SELECT layer, status, reason, duration_ms, candidate_count FROM memory_recall_layers
      WHERE account_id = ? AND conversation_id = ?
    `).all(this.accountId, this.conversationId) as Array<Record<string, unknown>>;
    const queryCandidates = this.db.prepare(`
      SELECT c.memory_id, c.layer, c.title, c.preview, c.revision, c.score, c.source, c.created_at
      FROM memory_recall_candidates c
      INNER JOIN memory_bindings b ON b.memory_id = c.memory_id AND b.account_id = c.account_id
      WHERE c.account_id = ? AND c.conversation_id = ? AND b.enabled = 1 AND c.layer = ?
      ORDER BY c.score DESC, c.created_at ASC LIMIT ?
    `);
    const layers = ['l1', 'l2', 'l3'] as const;
    const rows = layers.flatMap(layer => queryCandidates.all(
      this.accountId, this.conversationId, layer, layerLimit(layer, bounded),
    ) as Array<Record<string, unknown>>);
    const query = input.query?.trim().toLocaleLowerCase();
    const output: Record<string, unknown> = {};
    for (const layer of layers) {
      const state = layerStates.find(item => item.layer === layer);
      output[layer] = {
        status: String(state?.status ?? 'empty'),
        ...(state?.reason ? { reason: truncateText(String(state.reason), 300) } : {}),
        durationMs: Number(state?.duration_ms ?? 0),
        candidateCount: Number(state?.candidate_count ?? rows.filter(row => row.layer === layer).length),
        items: rows.filter(row => row.layer === layer).filter(row => {
          if (!query) return true;
          return `${String(row.title ?? '')}\n${String(row.preview ?? '')}`.toLocaleLowerCase().includes(query);
        }).slice(0, layerLimit(layer, bounded)).map(row => ({
          memoryId: String(row.memory_id),
          layer,
          title: truncateText(String(row.title ?? ''), 160),
          preview: truncateText(String(row.preview ?? ''), layerPreviewLimit(layer)),
          revision: String(row.revision ?? ''),
          score: Number(row.score ?? 0),
          source: String(row.source ?? 'conversation'),
          updatedAt: String(row.created_at ?? ''),
        })),
      };
    }
    const allDegraded = layers.every(layer => String(layerStates.find(item => item.layer === layer)?.status ?? 'empty') === 'degraded');
    return {
      layers: output,
      degraded: allDegraded,
      ...(allDegraded
        ? { advice: '长期记忆暂不可用；请基于当前请求规划，并在回复中说明未能参考历史记忆。' }
        : {}),
    };
  }

  /** The account memory assets the Planner may reference. */
  listMemoryAssets(limit?: number) {
    const gate = this.memoryRuntimeGate();
    if (!gate.available) {
      return {
        count: 0,
        items: [],
        degraded: true,
        degradedReason: truncateText(gate.reason ?? gate.mode, 300),
      };
    }
    const bounded = boundedLimit(limit);
    const rows = this.db.prepare(`
      SELECT memory_id, tdai_memory_id, layer, tdai_title, tdai_revision, source, enabled, confidence, created_at, updated_at
      FROM memory_bindings
      WHERE account_id = ?
      ORDER BY created_at DESC, memory_id ASC
      LIMIT ?
    `).all(this.accountId, bounded) as Array<Record<string, unknown>>;
    return {
      count: rows.length,
      items: rows.map(row => ({
        memoryId: String(row.memory_id),
        type: row.layer === 'l1' ? String(row.tdai_title || 'atomic') : row.layer === 'l2' ? 'scene' : 'persona',
        layer: String(row.layer ?? 'l1'),
        title: String(row.tdai_title ?? ''),
        revision: String(row.tdai_revision ?? ''),
        source: String(row.source ?? 'conversation'),
        enabled: Number(row.enabled ?? 1) === 1,
        confidence: row.confidence === null || row.confidence === undefined ? null : Number(row.confidence),
        createdAt: String(row.created_at ?? ''),
        updatedAt: String(row.updated_at ?? ''),
      })),
    };
  }

  getExecutorDiagnostics(input: { agentClassName?: string; limit?: number }) {
    const limit = boundedLimit(input.limit);
    const params: unknown[] = [];
    const classFilter = input.agentClassName?.trim()
      ? 'AND w.agent_class_name = ?'
      : '';
    if (classFilter) params.push(input.agentClassName!.trim());
    params.push(limit);
    const rows = this.db.prepare(`
      SELECT e.work_unit_id, w.agent_class_name, e.task_id, e.subtask_id,
             e.event_type, e.state, e.message, e.created_at
      FROM work_unit_events e
      JOIN work_units w ON w.id = e.work_unit_id
      LEFT JOIN tasks t ON t.id = e.task_id
      WHERE e.event_type = 'probe_failed'
        AND (e.task_id IS NULL OR t.conversation_id = ?)
      ${classFilter}
      ORDER BY e.created_at DESC
      LIMIT ?
    `).all(this.conversationId, ...params) as Array<Record<string, unknown>>;
    return {
      count: rows.length,
      failures: rows.map(row => ({
        workUnitId: row.work_unit_id,
        agentClassName: row.agent_class_name,
        taskId: row.task_id,
        subtaskId: row.subtask_id,
        eventType: row.event_type,
        state: row.state,
        reason: truncateText(String(row.message ?? ''), 800),
        createdAt: row.created_at,
      })),
    };
  }
}

export function createPlannerMcpServer(reader: PlannerDataReader): McpServer {
  const server = new McpServer({ name: 'metaclaw-planner', version: '1.0.0' });
  server.registerTool('search_tasks', {
    description: 'Search persisted MetaClaw tasks by text and status. Status values are exactly queued, running, needs_action, succeeded, failed, cancelled; any other value is rejected with invalidStatuses. Results are durable history; use get_runtime_state for the current active-task snapshot.',
    inputSchema: {
      query: z.string().max(500).optional(),
      statuses: z.array(z.enum(TASK_STATUSES)).max(TASK_STATUSES.length).optional(),
      limit: z.number().int().min(1).max(MAX_RESULTS).optional(),
    },
  }, async input => toolResult(reader.searchTasks(input)));
  server.registerTool('get_task_context', {
    description: 'Read one task status, snapshot, blockers, resources, completed items, pending items, next step, and the bounded failure diagnosis (conclusion reason, non-success operation results, last failed Attempt with its failure code and summary). Read it before re-requesting or repairing work from an earlier Task.',
    inputSchema: { taskId: z.string().min(1).max(160) },
  }, async input => toolResult(reader.getTaskContext(input.taskId)));
  server.registerTool('get_current_session_context', {
    description: 'Read bounded durable MetaClaw interaction and planning-decision audit facts for the current trusted session. The persisted AnyFusion-Pi session is the authority for dialogue continuity.',
    inputSchema: { limit: z.number().int().min(1).max(MAX_RESULTS).optional() },
  }, async input => toolResult(reader.getCurrentSessionContext(input.limit)));
  server.registerTool('get_planning_context', {
    description: 'Read current session Planner facts: the exact pending authorization request, canonical routing capabilities and AgentClasses, and one complete revision-scoped capability manual per enabled Executor. Call before executable planning or authorization resolution.',
    inputSchema: {},
  }, async () => toolResult(reader.getPlanningContext()));
  server.registerTool('get_session_interaction', {
    description: 'Read one bounded interaction side by stable ID only when the current user explicitly referenced it.',
    inputSchema: {
      interactionId: z.string().min(1).max(160),
      side: z.enum(['user', 'assistant']),
    },
  }, async input => toolResult(reader.getSessionInteraction(input)));
  server.registerTool('get_runtime_state', {
    description: 'Read the current persisted runtime snapshot without changing runtime state. This result overrides stale Planner conversation history for active, blocked, and cancelled Task status.',
    inputSchema: {},
  }, async () => toolResult(reader.getRuntimeState()));
  server.registerTool('list_executor_status', {
    description: 'List bounded Kernel executor class health and three recent safe execution outcomes. Static routing capabilities are already in Planner startup context.',
    inputSchema: {},
  }, async () => toolResult(reader.listExecutorStatus()));
  server.registerTool('get_executor_diagnostics', {
    description: 'Read recent bounded executor probe failures and their persisted safe reasons when the user asks why execution is blocked or an executor is unavailable.',
    inputSchema: {
      agentClassName: z.string().min(1).max(160).optional(),
      limit: z.number().int().min(1).max(MAX_RESULTS).optional(),
    },
  }, async input => toolResult(reader.getExecutorDiagnostics(input)));
  server.registerTool('search_memory', {
    description: 'Deprecated L1-only view. Use get_memory_context to inspect L1 atomic memories, L2 scene experience and L3 persona together. A referenced item must include its memoryId and revision in contextRefs; the body reaches the Executor only through execution evidence.',
    inputSchema: {
      query: z.string().min(1).max(500).optional(),
      limit: z.number().int().min(1).max(MAX_RESULTS).optional(),
    },
  }, async input => toolResult(reader.searchMemory(input)));
  server.registerTool('get_memory_context', {
    description: 'Read the current turn\'s bounded, account-scoped L1/L2/L3 memory candidates and per-layer availability. Optional query only filters this already-recalled snapshot; it does not search additional assets. Use relevant L3 preferences to make the subtask goal explicit. Add a memory ContextRef with memoryId and revision only when the Executor needs the source content; current user instructions override historical defaults. Memory bodies are delivered as execution evidence, never pasted into the prompt.',
    inputSchema: {
      query: z.string().max(500).optional(),
      limit: z.number().int().min(1).max(MAX_RESULTS).optional(),
    },
  }, async input => toolResult(reader.getMemoryContext(input)));
  server.registerTool('list_memory_assets', {
    description: 'List account-scoped memory asset inventory for inspection, including layer, title, revision and enabled state. This inventory is not the current-turn recall snapshot and must not be used to create ContextRefs; reference only items returned by get_memory_context.',
    inputSchema: {
      limit: z.number().int().min(1).max(MAX_RESULTS).optional(),
    },
  }, async input => toolResult(reader.listMemoryAssets(input.limit)));
  return server;
}

export async function runPlannerMcpServer(): Promise<void> {
  const home = process.env.METACLAW_HOME;
  const sessionId = process.env.METACLAW_PLANNER_SESSION_ID;
  if (!sessionId) throw new Error('METACLAW_PLANNER_SESSION_ID is required');
  const conversationId = process.env.METACLAW_PLANNER_CONVERSATION_ID;
  if (!conversationId) throw new Error('METACLAW_PLANNER_CONVERSATION_ID is required');
  const paths = resolvePlannerMcpRuntimePaths({
    home,
    databasePath: process.env.METACLAW_DB_PATH,
    configurationRoot: process.env.ANYFUSION_ACCOUNT_CONFIG_ROOT,
  });
  const dbPath = paths.databasePath;
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  const configurationRepository = new FileConfigurationRepository(paths.configurationRoot);
  const snapshot = await loadPlannerConfigurationSnapshot(
    configurationRepository,
    process.env.METACLAW_CONFIGURATION_REVISION,
  );
  const routingCatalog = buildPlannerRoutingCatalog(snapshot);
  const plannerView = buildPlannerConfigurationView(snapshot);
  const server = createPlannerMcpServer(
    new PlannerDataReader(
      db,
      sessionId,
      () => routingCatalog,
      conversationId,
      () => plannerView.executorCapabilityManuals ?? [],
      process.env.METACLAW_ACCOUNT_ID ?? 'local-default',
      parsePlannerAttachments(process.env.METAWORK_PLANNER_ATTACHMENTS_JSON),
    ),
  );
  await server.connect(new StdioServerTransport());
}

function parsePlannerAttachments(value: string | undefined): readonly PlannerAttachmentView[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isPlannerAttachmentView)
      .slice(0, 32)
      .map(attachment => ({
        attachmentId: attachment.attachmentId,
        name: truncateText(attachment.name, 240),
        mime: attachment.mime,
        size: attachment.size,
        availability: attachment.availability,
      }));
  } catch {
    return [];
  }
}

function isPlannerAttachmentView(value: unknown): value is PlannerAttachmentView {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.attachmentId === 'string'
    && typeof candidate.name === 'string'
    && typeof candidate.mime === 'string'
    && typeof candidate.size === 'number'
    && Number.isSafeInteger(candidate.size)
    && candidate.size >= 0
    && (candidate.availability === 'available' || candidate.availability === 'unavailable');
}

export function resolvePlannerMcpRuntimePaths(input: {
  home?: string;
  databasePath?: string;
  configurationRoot?: string;
}): { databasePath: string; configurationRoot: string } {
  const explicitDatabasePath = input.databasePath?.trim();
  const home = input.home?.trim();
  if (!explicitDatabasePath && !home) {
    throw new Error('METACLAW_HOME is required when METACLAW_DB_PATH is missing');
  }
  return {
    databasePath: explicitDatabasePath || join(home!, 'metaclaw.db'),
    configurationRoot: input.configurationRoot?.trim()
      || dirname(resolveMetaWorkPaths().configurationRevisions),
  };
}

export async function loadPlannerConfigurationSnapshot(
  repository: Pick<FileConfigurationRepository, 'readSnapshot'>,
  revisionId: string | undefined,
) {
  const normalizedRevisionId = revisionId?.trim();
  if (!normalizedRevisionId) {
    throw new Error('METACLAW_CONFIGURATION_REVISION is required');
  }
  return repository.readSnapshot(normalizedRevisionId);
}

function isMaterializableArtifact(publishedPath: string, expectedHash: string): boolean {
  if (!publishedPath || !expectedHash) return false;
  try {
    const info = lstatSync(publishedPath, { throwIfNoEntry: false });
    return Boolean(
      info?.isFile()
      && !info.isSymbolicLink()
      && hashContent(readFileSync(publishedPath)) === expectedHash,
    );
  } catch {
    return false;
  }
}

function toolResult(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}

function boundedLimit(limit?: number): number {
  return Math.max(1, Math.min(MAX_RESULTS, limit ?? DEFAULT_RESULTS));
}

function layerLimit(layer: 'l1' | 'l2' | 'l3', requested: number): number {
  return Math.min(requested, layer === 'l1' ? 5 : layer === 'l2' ? 3 : 1);
}

function layerPreviewLimit(layer: 'l1' | 'l2' | 'l3'): number {
  return layer === 'l1' ? 240 : layer === 'l2' ? 320 : 1_200;
}

function projectCapabilityManuals(
  manuals: readonly PlannerExecutorCapabilityManual[],
): Array<PlannerExecutorCapabilityManual & { truncated: boolean }> {
  return manuals
    .slice()
    .sort((left, right) => left.agentClassRef.localeCompare(right.agentClassRef))
    .map(manual => compactCapabilityManualForPlanner(manual));
}

const MAX_PLANNER_TAGS_PER_GROUP = 6;
const MAX_PLANNER_TAG_CHARS = 80;

/**
 * Compacts generated Executor capability manuals before handing them to the
 * Planner over MCP:
 * - Drops YAML frontmatter (duplicated in sibling fields)
 * - Drops `## 适合任务` / `## 不适合或应交接` / `## 路由说明` boilerplate
 * - Strips verbose multi-hundred-word per-model `routingNotes` prose inside
 *   `## 模型配置` (model selection belongs to the downstream Router/Kernel;
 *   the Planner only declares subtask `requiredCapabilities` and boundaries)
 * - Bounds `tags.bestFit` / `tags.avoid` to concise summaries instead of
 *   re-pasting dozens of 100-char model review sentences.
 * Non-generated custom manuals pass through unchanged.
 */
function compactCapabilityManualForPlanner(
  manual: PlannerExecutorCapabilityManual,
): PlannerExecutorCapabilityManual & { truncated: boolean } {
  const isGenerated = manual.markdown.includes('\nkind: executor-capability-manual\n');
  if (!isGenerated) return { ...manual, truncated: false };
  const withoutFrontmatter = manual.markdown.replace(/^---\n[\s\S]*?\n---\n+/u, '');
  const sections = withoutFrontmatter.split(/\n(?=## )/u);
  const kept: string[] = [];
  for (const section of sections) {
    if (
      section.startsWith('## 适合任务\n')
      || section.startsWith('## 不适合或应交接\n')
      || section.startsWith('## 路由说明\n')
    ) {
      continue;
    }
    if (section.startsWith('## 模型配置\n')) {
      const compactModelLines = section
        .split('\n')
        .filter(line => {
          if (!line.startsWith('  - ')) return true;
          // Keep compact factual attributes (capabilities, context limit, tiers,
          // user-defined model contributions) and drop verbose prose essays.
          return line.startsWith('  - 结构化输出：')
            || line.startsWith('  - 工具调用：')
            || line.startsWith('  - 视觉理解：')
            || line.startsWith('  - 图片生成：')
            || line.startsWith('  - 图片编辑：')
            || line.startsWith('  - 上下文上限：')
            || line.startsWith('  - 推理等级：')
            || line.startsWith('  - 用户定义的模型贡献：');
        });
      kept.push(compactModelLines.join('\n'));
      continue;
    }
    kept.push(section);
  }
  const compactTagList = (values: readonly string[] | undefined): string[] => (
    (values ?? [])
      .map(value => value.trim())
      .filter(Boolean)
      .slice(0, MAX_PLANNER_TAGS_PER_GROUP)
      .map(value => truncateText(value, MAX_PLANNER_TAG_CHARS))
  );
  return {
    ...manual,
    markdown: `${kept.join('\n').trimEnd()}\n`,
    tags: {
      bestFit: compactTagList(manual.tags?.bestFit),
      avoid: compactTagList(manual.tags?.avoid),
    },
    truncated: false,
  };
}

function safeJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string' || !value) return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

function sanitizeSnapshot(snapshot: Record<string, unknown>) {
  return {
    done: Array.isArray(snapshot.done) ? snapshot.done.slice(0, MAX_RESULTS).map(value => truncateText(String(value), 240)) : [],
    pending: Array.isArray(snapshot.pending) ? snapshot.pending.slice(0, MAX_RESULTS).map(value => truncateText(String(value), 240)) : [],
    nextStep: truncateText(String(snapshot.nextStep ?? ''), 500),
    pauseReason: truncateText(String(snapshot.pauseReason ?? ''), 500),
    createdAt: snapshot.createdAt,
  };
}

function sanitizePriority(value: unknown): Record<string, unknown> {
  const parsed = safeJson<unknown>(value, {});
  const priority = isRecord(parsed) ? parsed : {};
  if (typeof priority.semanticPriorityReason !== 'string') return priority;
  return {
    ...priority,
    semanticPriorityReason: truncateText(priority.semanticPriorityReason, 320),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Owner admission status expressed in the existing tool vocabulary. */
function planAdmissionActionFor(status: string | null): string {
  switch (status) {
    case null: return 'pending';
    case 'authorized':
    case 'queued':
    case 'deferred': return 'authorize_task_plan';
    case 'task_control': return 'authorize_task_control';
    case 'clarification': return 'request_clarification';
    case 'permission_resolution': return 'record_permission_resolution';
    case 'rejected': return 'reject_request';
    default: return 'no_op';
  }
}
