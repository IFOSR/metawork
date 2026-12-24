/**
 * 账户级 work-unit 认领与执行器恢复刷新服务簇（ADR-0031 第 2 节）。
 *
 * WorkUnitClaimService 与 ExecutorRecoveryRefreshService 是账户作用域服务。
 * ExecutorRecoveryRefreshService 的 onRecovered 回调前向引用
 * ControlExecutionRuntime，这里用可变引用 + bindControlExecutionRuntime 绑定，
 * 保持与 MetaclawSession 惰性实例字段一致的语义。
 */

import type Database from 'better-sqlite3';
import { ExecutorProbeError, WorkUnitClaimService } from '../execution/work-unit-claim-service.js';
import { ExecutorRecoveryRefreshService } from '../execution/executor-recovery-refresh-service.js';
import { ControlExecutorStatusProjector } from '../execution/control-executor-status-projector.js';
import { ExecutorSkillHealthService } from '../execution/executor-skill-health-service.js';
import type { ControlExecutorStatusRepo } from '../storage/executor-status-repo.js';
import { WorkUnitRepo } from '../storage/work-unit-repo.js';
import type { ExecutionRuntime, ExecutorRegistry } from '../execution/execution-runtime.js';
import type { ControlExecutionRuntime } from '../execution/control-execution-runtime.js';

export interface AccountCoordinatorServices {
  readonly workUnitClaimService: WorkUnitClaimService;
  readonly executorRecoveryRefreshService: ExecutorRecoveryRefreshService;
  /**
   * 技能包可用性巡检。缺省为 null（没有技能包解析器时不做巡检，执行层的
   * fail-closed 仍然兜底）。
   */
  readonly executorSkillHealthService: ExecutorSkillHealthService | null;
  bindControlExecutionRuntime(runtime: ControlExecutionRuntime): void;
}

export function buildAccountCoordinatorServices(deps: {
  db: Database.Database;
  executionRuntime: ExecutionRuntime;
  executorRegistry: ExecutorRegistry;
  kernelExecutorStatusRepo: ControlExecutorStatusRepo;
  getConfigurationRevision: () => string;
  /** 技能包解析器：缺省时不巡检。 */
  resolveSkillPackages?: (names: readonly string[]) => Promise<ReadonlyArray<{ name: string }>>;
  /** 当前修订的启用 Executor 及其绑定技能。 */
  listSkillBoundExecutors?: () => Array<{ agentClassRef: string; skills: readonly string[] }>;
}): AccountCoordinatorServices {
  const kernelExecutorStatusProjector = new ControlExecutorStatusProjector(deps.kernelExecutorStatusRepo);
  let kernelExecutionRuntimeRef: ControlExecutionRuntime | null = null;

  const workUnitClaimService = new WorkUnitClaimService(
    new WorkUnitRepo(deps.db),
    60_000,
    async (binding, mode) => {
      const result = await deps.executionRuntime.probeExecutor(binding);
      if (!result.available && result.failure) {
        kernelExecutorStatusProjector.recordExecutionOutcome({
          agentClassName: binding.agentClassRef,
          configurationRevision: binding.configurationRevision,
          attemptId: `${mode}_probe_${binding.agentClassRef}_${binding.configurationRevision}`,
          outcome: 'failed',
          failure: result.failure,
        });
      }
      if (!result.available) throw new ExecutorProbeError({
        ...(result.failure ?? { kind: 'configuration', scope: 'agent_class',
          code: 'executor_probe_failed', summary: 'Executor environment probe failed' }),
        stage: 'executor_probe', attemptStarted: false, externalSideEffect: false,
      });
      return true;
    },
  );

  const executorSkillHealthService = deps.resolveSkillPackages && deps.listSkillBoundExecutors
    ? new ExecutorSkillHealthService({
      statusProjector: kernelExecutorStatusProjector,
      listExecutors: async () => ({
        revisionId: deps.getConfigurationRevision(),
        executors: deps.listSkillBoundExecutors!(),
      }),
      resolveSkillPackages: deps.resolveSkillPackages,
    })
    : null;

  const executorRecoveryRefreshService = new ExecutorRecoveryRefreshService({
    statusRepo: deps.kernelExecutorStatusRepo,
    statusProjector: kernelExecutorStatusProjector,
    getConfigurationRevision: deps.getConfigurationRevision,
    probe: (name, configurationRevision, previousFailure) => {
      const binding = deps.executorRegistry.probeBindingForAgentClass(name, configurationRevision);
      return binding
        ? deps.executionRuntime.probeExecutor(binding, previousFailure)
        : Promise.resolve({
            available: false,
            failure: {
              kind: 'configuration',
              scope: 'agent_class',
              code: 'executor_binding_not_found',
              summary: `No Runtime binding is configured for AgentClass ${name} `
                + `at revision ${configurationRevision}`,
            },
          });
    },
    onRecovered: (name, configurationRevision, checkId) => (
      kernelExecutionRuntimeRef?.executorRecovered(name, configurationRevision, checkId)
    ),
  });

  return {
    workUnitClaimService,
    executorRecoveryRefreshService,
    executorSkillHealthService,
    bindControlExecutionRuntime: runtime => {
      kernelExecutionRuntimeRef = runtime;
    },
  };
}
