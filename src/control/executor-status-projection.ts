import { kernelFailure, type ControlFailure } from '../core/kernel-failure.js';

export const AGENT_CLASS_HEALTH_VALUES = ['unverified', 'healthy', 'error', 'disabled'] as const;
export type AgentClassHealth = typeof AGENT_CLASS_HEALTH_VALUES[number];

export interface RecentExecutionAttempt {
  attemptId?: string;
  completedAt: string;
  outcome: 'succeeded' | 'failed';
  failure: ControlFailure | null;
}

export type ExecutorRecoveryRefreshTrigger =
  | 'session_start'
  | 'planning_cycle'
  | 'task_recovery'
  | 'executor_changed'
  | 'manual';

export interface RecentExecutorRecoveryCheck {
  checkId: string;
  trigger: ExecutorRecoveryRefreshTrigger;
  startedAt: string;
  completedAt: string;
  outcome: 'recovered' | 'still_error' | 'probe_timeout';
  failure: ControlFailure | null;
}

export interface ControlExecutorStatusProjection {
  agentClassName: string;
  classHealth: AgentClassHealth;
  recentAttempts: RecentExecutionAttempt[];
  recentRecoveryChecks: RecentExecutorRecoveryCheck[];
  /**
   * 该 Executor 绑定了但此刻解析不到的技能包。
   *
   * 缺包不等于角色坏了：角色对不需要该技能的工序照常可用。因此它是独立事实，
   * 不进 classHealth —— classHealth 的错误会把角色整体下线。
   */
  missingSkills: string[];
  updatedAt: string;
}

/**
 * 记录技能包可用性。纯函数：只改这一个事实，不动健康与最近尝试。
 */
export function projectSkillHealth(
  current: ControlExecutorStatusProjection | null,
  input: {
    agentClassName: string;
    missingSkills: readonly string[];
    checkedAt: string;
  },
): ControlExecutorStatusProjection {
  const missingSkills = [...new Set(input.missingSkills.map(name => name.trim()).filter(Boolean))].sort();
  return {
    agentClassName: input.agentClassName,
    classHealth: current?.classHealth ?? 'unverified',
    recentAttempts: current?.recentAttempts ?? [],
    recentRecoveryChecks: current?.recentRecoveryChecks ?? [],
    missingSkills,
    updatedAt: input.checkedAt,
  };
}

export function projectExecutionOutcome(
  current: ControlExecutorStatusProjection | null,
  input: {
    agentClassName: string;
    attemptId: string;
    outcome: 'succeeded' | 'failed';
    completedAt: string;
    failure?: ControlFailure | null;
  },
): ControlExecutorStatusProjection {
  if (current?.recentAttempts.some(attempt => attempt.attemptId === input.attemptId)) {
    return current;
  }
  const failure = input.outcome === 'failed'
    ? kernelFailure(input.failure ?? { kind: 'unknown', scope: 'attempt', code: 'unknown', summary: 'unknown executor failure' })
    : null;
  const attempt: RecentExecutionAttempt = {
    attemptId: input.attemptId,
    completedAt: input.completedAt,
    outcome: input.outcome,
    failure,
  };
  // A provider entitlement failure must not disable the AgentClass: topping up
  // the account has to make the Executor usable again, and routing stays
  // capability-first. Only genuine class-level faults are permanent.
  const permanentClassFault = failure?.scope === 'agent_class'
    && ['authentication', 'configuration', 'adapter'].includes(failure.kind);
  return {
    agentClassName: input.agentClassName,
    classHealth: current?.classHealth === 'disabled'
      ? 'disabled'
      : input.outcome === 'succeeded'
        ? 'healthy'
        : permanentClassFault
          ? 'error'
          : current?.classHealth ?? 'unverified',
    recentAttempts: [attempt, ...(current?.recentAttempts ?? [])].slice(0, 10),
    recentRecoveryChecks: current?.recentRecoveryChecks ?? [],
    missingSkills: current?.missingSkills ?? [],
    updatedAt: input.completedAt,
  };
}

export function projectRecoveryCheck(
  current: ControlExecutorStatusProjection,
  input: RecentExecutorRecoveryCheck,
): ControlExecutorStatusProjection {
  if (current.recentRecoveryChecks.some(check => check.checkId === input.checkId)) return current;
  const check: RecentExecutorRecoveryCheck = {
    ...input,
    failure: input.failure ? kernelFailure(input.failure) : null,
  };
  return {
    ...current,
    classHealth: current.classHealth === 'error' && input.outcome === 'recovered'
      ? 'healthy'
      : current.classHealth,
    recentAttempts: current.recentAttempts,
    recentRecoveryChecks: [check, ...current.recentRecoveryChecks].slice(0, 10),
    updatedAt: input.completedAt,
  };
}
