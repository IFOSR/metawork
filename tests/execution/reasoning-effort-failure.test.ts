import { describe, expect, it } from 'vitest';
import type { ControlEvent, ControlSnapshot } from '../../src/control/control-contracts.js';
import { decideFailure } from '../../src/execution/failure-retry-policy.js';
import { normalizeExecutorFailure } from '../../src/executor/error-utils.js';
import { isUnknownTaskBlocker } from '../../src/task/task-blocker-guidance.js';

describe('provider rejection of a reasoning effort', () => {
  const raw = '400: {"message":"Unexpected reasoning effort high. Supported types are xhigh (default), medium, and low.",'
    + '"type":"BadRequestError","param":null,"code":400}';
  const failure = normalizeExecutorFailure(raw, false, { stage: 'attempt', actor: { modelRef: 'selected' } });
  const event = { schemaVersion: 5, id: 'event', type: 'execution_outcome', terminalKind: 'failed',
    taskId: 'task', subtaskId: 'subtask', attemptId: 'attempt', attemptKind: 'primary', failure,
  } as Extract<ControlEvent, { type: 'execution_outcome' }>;
  const snapshot = { type: 'dispatch', task: { id: 'task', status: 'running' },
    subtasks: [{ id: 'subtask', status: 'ready' }], automaticRecoveryAllowed: true, recoverySafety: 'read_only',
  } as Extract<ControlSnapshot, { type: 'dispatch' }>;

  it('keeps the upstream diagnostic and gives a specific configuration action without retrying', () => {
    expect(failure).toMatchObject({
      kind: 'configuration', scope: 'attempt', code: 'unsupported_reasoning_effort', retryable: false,
      provider: { httpStatus: 400 }, actor: { modelRef: 'selected' }, summary: raw, detail: raw,
      label: expect.stringContaining('推理等级'),
    });
    const decision = decideFailure(event, snapshot);
    expect(decision.action).toEqual({ type: 'block_work', taskId: 'task', subtaskId: 'subtask' });
    expect(decision.reason).toContain('跟随服务端默认值');
    expect(isUnknownTaskBlocker(decision.reason)).toBe(false);
  });

  it('preserves cancellation and uncertainty about external effects', () => {
    expect(normalizeExecutorFailure(raw, true).kind).toBe('cancelled');
    const blocked = decideFailure(event, { ...snapshot, recoverySafety: 'external_non_idempotent' });
    expect(blocked.action.type).toBe('block_work');
    expect(isUnknownTaskBlocker(blocked.reason)).toBe(true);
  });

  it.each([
    '400 Unsupported value: \'reasoning.effort\' does not support \'high\'',
    '400: Invalid reasoning_effort',
  ])('recognizes explicit effort errors in %s', message => {
    expect(normalizeExecutorFailure(message).code).toBe('unsupported_reasoning_effort');
  });

  it.each([
    '400: {"message":"Invalid tool choice","type":"BadRequestError"}',
    '400: {"message":"Invalid request","reasoning_effort":"high"}',
    'Unexpected reasoning effort high',
  ])('does not reinterpret unrelated failures in %s', message => {
    expect(normalizeExecutorFailure(message).kind).toBe('unknown');
  });
});
