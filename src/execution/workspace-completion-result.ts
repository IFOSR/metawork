import type { Subtask } from '../core/types.js';
import type { ConversationResultDelivery } from '../session/conversation-session.js';
import type { ExecutorAttemptReceiptRepo } from '../storage/executor-attempt-receipt-repo.js';
import type { ResultObjectRepo } from '../storage/result-object-repo.js';
import { resolveSafeResult } from '../task/safe-result-identity.js';
import { redactSensitiveText } from '../utils/redact-sensitive-text.js';

/**
 * When a full multi-subtask DAG converges into one unique terminal report node
 * (every other completed subtask is a direct or transitive upstream dependency
 * of that sink), the sink's certified report already synthesizes all upstream
 * handoffs and can be delivered directly without an extra Manager rewrite turn.
 */
export function selectUniqueSynthesisSource<T extends { subtask: Subtask }>(
  sources: readonly T[],
  completionKind: 'full' | 'partial_accepted' = 'full',
): T | null {
  if (completionKind !== 'full' || sources.length <= 1) return null;
  const byId = new Map(sources.map(source => [source.subtask.id, source]));
  const dependedOn = new Set<string>();
  for (const source of sources) {
    for (const dep of source.subtask.dependencies ?? []) {
      if (byId.has(dep.fromSubtaskId)) dependedOn.add(dep.fromSubtaskId);
    }
  }
  const sinks = sources.filter(source => !dependedOn.has(source.subtask.id));
  if (sinks.length !== 1) return null;
  const sink = sinks[0]!;
  if (sink.subtask.deliveryKind !== 'report') return null;
  // Verify every other completed node is reachable upstream from the sink.
  const reachable = new Set<string>([sink.subtask.id]);
  const queue: string[] = [sink.subtask.id];
  while (queue.length > 0) {
    const current = byId.get(queue.pop()!);
    if (!current) continue;
    for (const dep of current.subtask.dependencies ?? []) {
      if (byId.has(dep.fromSubtaskId) && !reachable.has(dep.fromSubtaskId)) {
        reachable.add(dep.fromSubtaskId);
        queue.push(dep.fromSubtaskId);
      }
    }
  }
  return reachable.size === sources.length ? sink : null;
}

/** A Workspace completion must cross the same durable result boundary as an Attempt. */
export function workspaceCompletionResult(input: {
  accountId: string;
  taskId: string;
  generationId: string;
  resultId: string;
  subtasks: Subtask[];
  receipts: ExecutorAttemptReceiptRepo;
  results: ResultObjectRepo;
  summary?: string;
  serviceStatus?: string;
  acceptedAttemptIds?: ReadonlySet<string>;
  completionKind?: 'full' | 'partial_accepted';
}): ConversationResultDelivery | null {
  const sources = workspaceCompletionSources(input);
  if (!sources) return null;
  const uniqueSynthesis = selectUniqueSynthesisSource(sources, input.completionKind ?? 'full');
  if (sources.length > 1 && !uniqueSynthesis && !input.summary?.trim()) return null;
  const primary = uniqueSynthesis ?? sources.at(-1)!;
  const body = sources.length === 1
    ? sources[0]!.content
    : input.summary?.trim() || uniqueSynthesis!.content;
  const content = redactSensitiveText(['任务已完成。',
    ...(input.serviceStatus ? [input.serviceStatus, '执行阶段记录：'] : []),
    body,
  ].join('\n\n'));
  const object = input.results.putObject({
    resultId: input.resultId, accountId: input.accountId, taskId: input.taskId,
    generationId: input.generationId, sourceSubtaskId: primary.subtask.id,
    attemptId: primary.safe.resultOwnerAttemptId, kind: 'business_result',
    mediaType: 'text/markdown', content, completeness: 'complete', retentionClass: 'task',
  });
  return { resultId: object.resultId, content, completeness: 'complete', certification: 'certified' };
}

export function workspaceCompletionSources(input: {
  accountId: string;
  taskId: string;
  generationId: string;
  subtasks: Subtask[];
  receipts: ExecutorAttemptReceiptRepo;
  results: ResultObjectRepo;
  /**
   * Attempts whose result the user explicitly accepted. Task facts already
   * treat such a receipt as its node's completion evidence; the final answer
   * must use the same rule instead of demanding `terminalState === 'completed'`
   * (2026-11-11: acceptance advanced the graph but completion then failed with
   * `workspace_completion_missing_certified_results`, leaving the Task blocked).
   */
  acceptedAttemptIds?: ReadonlySet<string>;
}): Array<{ title: string; content: string; subtask: Subtask; safe: NonNullable<ReturnType<typeof resolveSafeResult>> }> | null {
  const receipts = input.receipts.listByTask(input.taskId);
  const acceptedAttemptIds = input.acceptedAttemptIds ?? new Set<string>();
  const isAccepted = (attemptId: string) => acceptedAttemptIds.has(attemptId);
  const sources = input.subtasks.map(subtask => {
    const receipt = receipts.find(item =>
      item.subtaskId === subtask.id && item.generationId === input.generationId
      && (item.terminalState === 'completed' || isAccepted(item.attemptId)));
    if (!receipt) return null;
    const safe = resolveSafeResult({
      accountId: input.accountId, receipt,
      findObject: id => input.results.findObject(id),
      findReceipt: id => input.receipts.findByAttemptId(id),
    });
    if (!safe) return null;
    // Result objects are immutable. A metadata-only contract correction can
    // certify its source's safe bytes without rewriting their original
    // `partial` marker. The completed correction receipt and the verified
    // source identity above are the certification, not that historical marker.
    const certifiedSource = receipt.attemptKind === 'contract_correction'
      && safe.sourceAttemptId === safe.resultOwnerAttemptId;
    if (safe.object.completeness !== 'complete' && !certifiedSource && !isAccepted(receipt.attemptId)) return null;
    const content = input.results.readRange(safe.object.resultId, 0, safe.object.byteLength).content;
    return { title: subtask.title, content, subtask, safe };
  });
  if (sources.length === 0 || sources.some(source => !source)) return null;
  return sources.filter(source => source !== null);
}
