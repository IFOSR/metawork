/**
 * AccountRuntime（ADR-0031 第 2 节）。
 *
 * 一个账户的单一运行时协调者。它拥有账户级 durable recovery 与 Kernel 单写
 * 协调器。startup recovery 在账户激活时只运行一次，而非每次连接或每个
 * Conversation 各跑一次。
 *
 * 生命周期：attachClient/detachClient 跟踪已连接客户端，setActiveWork 跟踪
 * 活动工作；closeWhenIdle 仅在无客户端且无活动工作时 dispose 一次。
 */

import type { Task } from '../core/types.js';
import { isTerminalTaskStatus } from '../task/task-state.js';
import { measureNavigationStageSync } from '../utils/navigation-diagnostics.js';
import type { AccountControlCoordinator } from './account-control-coordinator.js';
import type { AccountControlServices } from './account-control-services.js';
import type { AccountRepositories } from './account-repositories.js';
import type { AccountWorkspaceServices } from './account-workspace-services.js';
import type { AccountExecutionServices } from './account-execution-services.js';
import type { AccountTaskServices } from './account-task-services.js';
import type { AccountCoordinatorServices } from './account-coordinator-services.js';
import type { AccountRuntimeExecutionServices } from './account-runtime-execution-services.js';
import type { AccountPlannerServices } from './account-planner-services.js';
import type { AccountPermissionService } from './account-permission-service.js';
import type { AccountRuntimeHandle, ConversationRuntimePort } from './account-runtime-ports.js';
import {
  ConfigurationActivationGate,
  type ConfigurationActivationStatusSnapshot,
  type UnfinishedWorkSummary,
} from '../configuration/configuration-activation-gate.js';
import {
  ConversationActivityProjector,
  type ConversationActivityProjection,
} from '../workspace/conversation-activity-projector.js';
import { inspectApplicationAgainstSources } from '../execution/control-application-recovery.js';

export interface AccountRuntimeDeps {
  readonly accountId: string;
  readonly kernelCoordinator: AccountControlCoordinator;
  readonly kernelServices: AccountControlServices;
  readonly repositories: AccountRepositories;
  readonly workspaceServices: AccountWorkspaceServices;
  readonly executionServices?: AccountExecutionServices;
  readonly taskServices?: AccountTaskServices;
  readonly coordinatorServices?: AccountCoordinatorServices;
  readonly runtimeExecutionServices?: AccountRuntimeExecutionServices;
  readonly plannerServices?: AccountPlannerServices;
  readonly permissionService?: AccountPermissionService;
  readonly configurationActivationGate?: ConfigurationActivationGate;
  readonly recoverDurableStartup: () => Promise<void>;
  readonly reviewTaskPoolOnTimer?: (nowMs: number) => Promise<boolean>;
  readonly onConversationActivityChanged?: (
    conversationId: string,
    activity: ConversationActivityProjection,
  ) => Promise<void> | void;
  readonly dispose?: () => Promise<void>;
}

/**
 * 配置事务进行中时新工作接收的对称拒绝（ADR-0033 2026-09-19 修正案）。
 * 调用方应把它映射为明确的“配置正在更新，请稍后重试”反馈。
 */
export class WorkAdmissionBlockedError extends Error {
  readonly code = 'configuration_updating';

  constructor(message = '系统正在更新配置，暂时不能开始新工作，请稍后重试。') {
    super(message);
    this.name = 'WorkAdmissionBlockedError';
  }
}

/** 未结束任务摘要的展示条数上限；count 仍包含全部记录。 */
const MAX_UNFINISHED_WORK_ITEMS = 20;

/** 仍可继续、因此阻止配置写入的任务状态（严格空闲规则）。 */
const UNFINISHED_TASK_STATUSES = ['queued', 'running', 'needs_action'] as const;

export class AccountRuntime implements AccountRuntimeHandle {
  private initialized = false;
  private initialization: Promise<void> | null = null;
  private disposed = false;
  private closing: Promise<void> | null = null;
  private attachedClients = 0;
  private activeWorkCount = 0;
  private workReservationCount = 0;
  private readonly activePlannerTurns = new Map<string, { count: number; updatedAt: string }>();
  private periodicReview: Promise<boolean> | null = null;
  private readonly configurationActivationGate: ConfigurationActivationGate;

  constructor(private readonly deps: AccountRuntimeDeps) {
    this.configurationActivationGate = deps.configurationActivationGate
      ?? new ConfigurationActivationGate(() => this.getConfigurationActivationFacts());
  }

  get accountId(): string {
    return this.deps.accountId;
  }

  get kernelCoordinator(): AccountControlCoordinator {
    return this.deps.kernelCoordinator;
  }

  get kernelServices(): AccountControlServices {
    return this.deps.kernelServices;
  }

  get repositories(): AccountRepositories {
    return this.deps.repositories;
  }

  get workspaceServices(): AccountWorkspaceServices {
    return this.deps.workspaceServices;
  }

  get executionServices(): AccountExecutionServices | undefined {
    return this.deps.executionServices;
  }

  get taskServices(): AccountTaskServices | undefined {
    return this.deps.taskServices;
  }

  get coordinatorServices(): AccountCoordinatorServices | undefined {
    return this.deps.coordinatorServices;
  }

  get runtimeExecutionServices(): AccountRuntimeExecutionServices | undefined {
    return this.deps.runtimeExecutionServices;
  }

  get plannerServices(): AccountPlannerServices | undefined {
    return this.deps.plannerServices;
  }

  get permissionService(): AccountPermissionService | undefined {
    return this.deps.permissionService;
  }

  /** 单飞行、幂等的账户激活恢复。 */
  initialize(): Promise<void> {
    if (this.initialized) return Promise.resolve();
    if (this.initialization) return this.initialization;
    this.initialization = Promise.resolve()
      .then(() => this.deps.recoverDurableStartup())
      .then(() => {
        this.initialized = true;
      })
      .catch(error => {
        this.initialization = null;
        throw error;
      });
    return this.initialization;
  }

  attachClient(): void {
    if (this.disposed) throw new Error(`AccountRuntime is closed: ${this.accountId}`);
    if (this.closing) throw new Error(`AccountRuntime is closing: ${this.accountId}`);
    this.attachedClients += 1;
  }

  detachClient(): void {
    this.attachedClients = Math.max(0, this.attachedClients - 1);
  }

  beginWork(): void {
    if (this.disposed) throw new Error(`AccountRuntime is closed: ${this.accountId}`);
    if (this.closing) throw new Error(`AccountRuntime is closing: ${this.accountId}`);
    if (this.configurationActivationGate.isActivationInProgress()) {
      throw new WorkAdmissionBlockedError();
    }
    this.activeWorkCount += 1;
  }

  endWork(): void {
    this.activeWorkCount = Math.max(0, this.activeWorkCount - 1);
  }

  /**
   * 业务工作 reservation：从已认证的接收入口持有到 Planner 完成或任务持久化，
   * 消除“尚未 beginWork”的门禁空窗。配置事务进行中拒绝新 reservation。
   */
  reserveWork(): void {
    this.beginWork();
    this.workReservationCount += 1;
  }

  releaseWork(): void {
    this.workReservationCount = Math.max(0, this.workReservationCount - 1);
    this.endWork();
  }

  setConversationPlannerActive(
    conversationId: string,
    active: boolean,
    updatedAt = new Date().toISOString(),
  ): void {
    if (active) {
      this.activePlannerTurns.set(conversationId, { count: 1, updatedAt });
    } else {
      this.activePlannerTurns.delete(conversationId);
    }
    void this.publishConversationActivity(conversationId).catch(() => undefined);
  }

  getConversationActivity(
    conversationId: string,
    fallbackUpdatedAt: string,
  ): ConversationActivityProjection {
    return this.getConversationActivities([{ conversationId, updatedAt: fallbackUpdatedAt }])
      .get(conversationId)!;
  }

  getConversationActivities(
    conversations: readonly { conversationId: string; updatedAt: string }[],
  ): ReadonlyMap<string, ConversationActivityProjection> {
    return measureNavigationStageSync(
      'activity_projection', () => this.buildConversationActivities(conversations), conversations.length,
    );
  }

  private buildConversationActivities(
    conversations: readonly { conversationId: string; updatedAt: string }[],
  ): ReadonlyMap<string, ConversationActivityProjection> {
    if (conversations.length === 0) return new Map();
    const taskRuntimeService = this.deps.taskServices?.taskRuntimeService;
    const tasks = taskRuntimeService?.listTasksByConversation
      ? conversations.flatMap(item => taskRuntimeService.listTasksByConversation(item.conversationId))
      : taskRuntimeService?.listTasks() ?? [];
    const activeAttemptTaskIds = taskRuntimeService
      ? [
          ...(this.deps.runtimeExecutionServices?.dispatchItemRepo?.listBlocking?.() ?? [])
            .map(item => item.taskId),
          ...this.deps.workspaceServices.attemptExecutionRepository.listActive()
          .map(item => item.taskId),
        ]
      : [];
    const activeAttemptUpdatedAt = taskRuntimeService
      ? [
          ...(this.deps.runtimeExecutionServices?.dispatchItemRepo?.listBlocking?.() ?? [])
            .map(item => ({ taskId: item.taskId, updatedAt: item.updatedAt })),
          ...this.deps.workspaceServices.attemptExecutionRepository.listActive()
            .map(item => ({ taskId: item.taskId, updatedAt: item.updatedAt })),
        ]
      : [];
    const projector = new ConversationActivityProjector({
      plannerTurns: [...this.activePlannerTurns.entries()].map(([id, turn]) => ({
        conversationId: id,
        updatedAt: turn.updatedAt,
      })),
      tasks: tasks.map(task => ({
        id: task.id,
        originConversationId: task.conversationId ?? this.originConversationId(task.id),
        status: task.status,
        dependencies: task.dependencies,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
      })),
      activeAttemptTaskIds,
      activeAttemptUpdatedAt,
      // Same durable facts TaskView consumes, so both surfaces agree on the
      // phase instead of the card assuming "no Replan Job".
      openReplanJobTaskIds: this.collectOpenReplanJobTaskIds(tasks),
      pendingRetryWakeTaskIds: this.collectPendingRetryWakeTaskIds(tasks),
    });
    return new Map(conversations.map(({ conversationId, updatedAt }) => [
      conversationId, projector.project(conversationId, updatedAt),
    ]));
  }

  /**
   * Activity publication is a presentation projection: an optional repository
   * that is absent or not queryable must degrade the projection, never turn the
   * whole activity update into a failure. The TaskView surface has the same
   * facts available for an authoritative read.
   */
  private collectOpenReplanJobTaskIds(tasks: readonly Task[]): string[] {
    const repo = this.deps.runtimeExecutionServices?.generationReplanRepo;
    if (!repo) return [];
    try {
      return tasks
        .filter(task => repo.listByTask(task.id)
          .some(job => ['pending_quiescence', 'planning', 'submitted', 'waiting_for_availability']
            .includes(job.status)))
        .map(task => task.id);
    } catch {
      return [];
    }
  }

  private collectPendingRetryWakeTaskIds(tasks: readonly Task[]): string[] {
    try {
      const repo = this.deps.runtimeExecutionServices?.retryWakeRepo;
      if (!repo) return [];
      return tasks
        .filter(task => repo.findBlockingByTask(task.id).length > 0)
        .map(task => task.id);
    } catch {
      return [];
    }
  }

  refreshConversationActivity(conversationId: string): Promise<void> {
    return this.publishConversationActivity(conversationId);
  }

  getConfigurationActivationStatus(): ConfigurationActivationStatusSnapshot {
    return this.configurationActivationGate.getStatus();
  }

  async withConfigurationActivation<T>(operation: () => Promise<T>): Promise<T> {
    return this.configurationActivationGate.withActivation(operation);
  }

  isBusy(): boolean {
    return this.attachedClients > 0 || this.activeWorkCount > 0;
  }

  getConfigurationActivationFacts() {
    const taskRuntimeService = this.deps.taskServices?.taskRuntimeService;
    const activeTasks = taskRuntimeService?.listTasksByStatus('running') ?? [];
    const dispatchItems = this.deps.runtimeExecutionServices?.dispatchItemRepo.listBlocking() ?? [];
    const activeDispatchItems = dispatchItems.filter(item => [
      'pending_launch', 'launching', 'running', 'cancelling', 'uncertain',
    ].includes(item.status));
    const activeAttempts = this.deps.workspaceServices.attemptExecutionRepository.listActive();
    const activeLeases = this.deps.runtimeExecutionServices?.resourceLeaseService.findActive() ?? [];
    const activeTaskIds = new Set<string>(activeTasks.map(task => task.id));
    const addOperationalTask = (taskId: string): void => {
      const task = taskRuntimeService?.findTask(taskId);
      // A terminal Task can retain a slot briefly while safe cleanup or
      // recovery converges. That is a runtime blocker, but it is no longer a
      // background-running Task and must not be reported as one.
      if (!task || !isTerminalTaskStatus(task.status)) activeTaskIds.add(taskId);
    };
    for (const item of activeDispatchItems) addOperationalTask(item.taskId);
    for (const attempt of activeAttempts) addOperationalTask(attempt.taskId);
    for (const lease of activeLeases) addOperationalTask(lease.taskId);
    const occupiedConversationIds = new Set<string>();
    let slotRecoveryInProgress = false;
    for (const slot of this.deps.repositories.conversationTaskSchedulerRepo.listSlots()) {
      if (slot.state === 'occupied' || slot.state === 'releasing' || slot.state === 'recovery_blocked') {
        occupiedConversationIds.add(slot.conversationId);
        if (slot.state === 'releasing' || slot.state === 'recovery_blocked') slotRecoveryInProgress = true;
        if (slot.activeTaskId) addOperationalTask(slot.activeTaskId);
      }
    }
    const publicationPending = this.deps.runtimeExecutionServices?.publicationRepo
      .hasAnyBlockingResidue() ?? activeTasks.some(task => {
        const generation = this.deps.repositories.workGraphRevisionRepo.findActive(task.id);
        return this.deps.runtimeExecutionServices?.publicationRepo.hasBlockingResidue(
          task.id,
          generation?.generationId,
        ) ?? false;
      });
    return {
      activeTaskId: [...activeTaskIds].sort()[0] ?? null,
      activeTaskIds: [...activeTaskIds].sort(),
      activeConversationCount: occupiedConversationIds.size,
      plannerTurnActive: this.activeWorkCount > this.workReservationCount,
      activeAttemptCount: new Set([
        ...activeDispatchItems.map(item => item.attemptId),
        ...activeAttempts.map(attempt => attempt.attemptId),
      ]).size,
      activeLeaseCount: activeLeases.length,
      publicationPending,
      recoveryInProgress: Boolean(
        (this.initialization && !this.initialized) || this.periodicReview || slotRecoveryInProgress,
      ),
      pendingWorkRequestCount: this.workReservationCount,
      unfinishedWork: this.getUnfinishedWorkSummary(),
    };
  }

  private getUnfinishedWorkSummary(): UnfinishedWorkSummary {
    const taskRuntimeService = this.deps.taskServices?.taskRuntimeService;
    if (!taskRuntimeService) return { count: 0, items: [] };
    const unfinished = UNFINISHED_TASK_STATUSES.flatMap(status => (
      taskRuntimeService.listTasksByStatus(status)
    ));
    return {
      count: unfinished.length,
      items: unfinished.slice(0, MAX_UNFINISHED_WORK_ITEMS).map(task => ({
        taskId: task.id,
        status: task.status,
        conversationId: task.conversationId ?? this.originConversationId(task.id),
      })),
    };
  }

  reviewTaskPoolOnTimer(nowMs = Date.now()): Promise<boolean> {
    if (this.disposed || this.closing) return Promise.resolve(false);
    // 配置事务期间不启动定时恢复副作用；下一个定时周期再试。
    if (this.configurationActivationGate.isActivationInProgress()) {
      return Promise.resolve(false);
    }
    if (this.periodicReview) return this.periodicReview;
    const operation = this.deps.reviewTaskPoolOnTimer?.(nowMs) ?? Promise.resolve(false);
    const review = operation.finally(() => {
      if (this.periodicReview === review) this.periodicReview = null;
    });
    this.periodicReview = review;
    return review;
  }

  async closeWhenIdle(): Promise<'closed' | 'busy'> {
    if (this.isBusy()) return 'busy';
    if (this.disposed) return 'closed';
    this.closing ??= Promise.resolve()
      .then(async () => {
        if (this.periodicReview) await this.periodicReview;
      })
      .then(() => (this.deps.dispose ?? (async () => undefined))())
      .then(() => {
        this.disposed = true;
      })
      .catch(error => {
        this.closing = null;
        throw error;
      });
    await this.closing;
    return 'closed';
  }

  getConversationPort(): ConversationRuntimePort {
    const taskRuntimeService = this.deps.taskServices?.taskRuntimeService;
    const coordinator = this.deps.coordinatorServices;
    return {
      accountId: this.accountId,
      proposals: this.deps.repositories.planProposalRepo,
      turnCancellations: this.deps.repositories.turnCancellationStore,
      planning: this.deps.plannerServices?.planningAgent ?? null,
      permissions: this.deps.permissionService ?? null,
      queries: {
        findTask: taskId => taskRuntimeService?.findTask(taskId) ?? null,
        listTasks: () => taskRuntimeService?.listTasks() ?? [],
        listTasksByStatus: status => taskRuntimeService?.listTasksByStatus(status) ?? [],
        listSubtasks: taskId => this.deps.repositories.subtaskRepo.listByTask(taskId),
        findSubtask: subtaskId => this.deps.repositories.subtaskRepo.findById(subtaskId),
        listCapacityBlockedTasks: () => (
          taskRuntimeService?.listTasksByStatus('needs_action') ?? []
        ).flatMap(task => task.dependencies
          .filter(dependency => dependency.type === 'kernel_capacity' && dependency.status === 'waiting')
          .flatMap(dependency => {
            const subtask = this.deps.repositories.subtaskRepo.listActiveByTask(task.id)
              .find(item => item.status === 'ready');
            return subtask
              ? [{ taskId: task.id, subtaskId: subtask.id, blockedAt: dependency.createdAt }]
              : [];
          })),
        listExecutorStatuses: configurationRevision => (
          this.deps.repositories.kernelExecutorStatusRepo.list(configurationRevision)
        ),
        listWorkGraphTaskIds: () => this.deps.repositories.subtaskRepo.listTaskIds(),
        findOldestPendingPermission: conversationId => (
          this.deps.workspaceServices.permissionRepository
            .findOldestPendingForConversation(conversationId)
        ),
        listIntegratedPublications: taskIds => (
          this.deps.runtimeExecutionServices?.publicationRepo.listIntegratedByTaskIds(taskIds) ?? []
        ),
        listRecoveryApplications: taskId => (
          this.deps.kernelServices.recoveryItems.listRecoveryItems(taskId)
        ),
        findRecoveryApplication: recoveryItemId => (
          this.deps.kernelServices.recoveryItems.findRecoveryItem(recoveryItemId)
        ),
        diagnoseRecoveryApplication: decisionId => {
          const application = this.deps.kernelServices.recoveryItems
            .findRecoveryItem(decisionId);
          if (!application) return null;
          return inspectApplicationAgainstSources(application, {
            readDispatchRecoveryFacts: item => this.deps.kernelServices.recoveryItems.readDispatchRecoveryFacts(item),
            findTask: taskId => {
              const task = this.deps.taskServices?.taskRuntimeService.findTask(taskId);
              return task
                ? {
                    id: task.id,
                    status: task.status,
                    dependencies: task.dependencies.map(dependency => ({
                      type: dependency.type,
                      status: dependency.status,
                    })),
                  }
                : null;
            },
            listSubtasks: taskId => this.deps.repositories.subtaskRepo.listByTask(taskId)
              .map(subtask => ({ id: subtask.id, status: subtask.status })),
            listDispatchItems: taskId => (
              this.deps.runtimeExecutionServices?.dispatchItemRepo.listByTask(taskId) ?? []
            ).map(item => ({
              attemptId: item.attemptId,
              decisionId: item.decisionId,
              causationId: null,
              subtaskId: item.subtaskId,
              generationId: item.generationId,
              attemptKind: item.attemptKind,
              bindingFingerprint: item.bindingFingerprint,
              configurationRevision: item.configurationRevision,
              sourceAttemptId: item.sourceAttemptId,
              status: item.status,
            })),
            findWorkGraphRevision: (taskId, revision) => {
              const record = this.deps.repositories.workGraphRevisionRepo.find(taskId, revision);
              return record
                ? {
                    revision: record.revision,
                    generationId: record.generationId,
                    authorizedOperationId: record.authorizedOperationId,
                    status: record.status,
                  }
                : null;
            },
            findReplanRequest: (taskId, generationId, sourceRevision) => (
              this.deps.runtimeExecutionServices?.generationReplanRepo.findByGeneration(
                taskId,
                generationId,
                sourceRevision,
              ) ?? null
            ),
            findReplanRequestById: id => (
              this.deps.runtimeExecutionServices?.generationReplanRepo.find(id) ?? null
            ),
          });
        },
        listRecoveryEffects: taskId => (
          this.deps.repositories.effectOutboxRepo.listRecoveryItems(taskId)
        ),
        findRecoveryEffect: recoveryItemId => (
          this.deps.repositories.effectOutboxRepo.find(recoveryItemId)
        ),
        findActiveWorkGraphRevision: taskId => (
          this.deps.repositories.workGraphRevisionRepo.findActive(taskId)
        ),
        listTaskEvidence: (taskId, generationId) => (
          this.deps.repositories.taskExecutionEvidenceRepo
            .listTaskEvidenceByGeneration(taskId, generationId)
        ),
        listAttemptReceipts: taskId => (
          this.deps.repositories.attemptReceiptRepo.listByTask(taskId)
        ),
        getConversationTaskSlot: conversationId => (
          this.deps.repositories.conversationTaskSchedulerRepo.getSlot(conversationId)
        ),
        listQueuedTaskIds: conversationId => (
          this.deps.repositories.conversationTaskSchedulerRepo.listQueuedTasks(conversationId)
        ),
        getQueuedTaskReason: taskId => (
          this.deps.repositories.conversationTaskSchedulerRepo.getQueuedReason(taskId)
        ),
        listConversationTaskSlots: () => (
          this.deps.repositories.conversationTaskSchedulerRepo.listSlots()
        ),
        listCompletionResidue: taskId => (
          this.deps.runtimeExecutionServices?.cancellationCoordinator
            .completionBlockedReasons(
              taskId,
              this.deps.repositories.workGraphRevisionRepo.findActive(taskId)?.generationId ?? null,
            ) ?? []
        ),
      },
      commands: {
        submitControl: this.deps.kernelCoordinator.submit.bind(this.deps.kernelCoordinator),
        materializeCompletedEvidence: (taskId, revision) => {
          this.deps.repositories.workGraphRuntimeService
            .materializeCompletedEvidence(taskId, revision);
        },
        resolveRecoveryApplication: (recoveryItemId, resolution, now) => {
          this.deps.kernelServices.recoveryItems.resolveRecoveryItem(
            recoveryItemId,
            resolution,
            now,
          );
        },
        resolveRecoveryEffect: (recoveryItemId, resolution, now) => {
          this.deps.repositories.effectOutboxRepo.resolve(recoveryItemId, resolution, now);
        },
        refreshExecutors: input => {
          if (!coordinator) throw new Error('Executor recovery service is unavailable');
          // 技能包可用性巡检与恢复巡检同周期：两者都是「角色此刻能不能接活」
          // 的事实，缺一个都会让派发拿到过期的候选集。
          void coordinator.executorSkillHealthService?.refresh().catch(() => undefined);
          return coordinator.executorRecoveryRefreshService.refresh(input);
        },
        // Cancelling a planning turn now closes the Manager's turn; the Manager
        // transport has no per-session planner process to abort.
        cancelPlannerTurn: () => Promise.resolve(),
      },
      execution: this.deps.executionServices && this.deps.taskServices
        ? {
            activeExecutions: this.deps.executionServices.executionRuntime,
            listExecutorAgentClassNames: () => (
              this.deps.taskServices!.agentClassService.listExecutorAgentClassNames()
            ),
          }
        : null,
    };
  }

  private originConversationId(taskId: string): string | null {
    const task = this.deps.taskServices?.taskRuntimeService.findTask(taskId);
    if (task?.conversationId) return task.conversationId;
    return null;
  }

  private async publishConversationActivity(conversationId: string): Promise<void> {
    if (!this.deps.onConversationActivityChanged) return;
    await this.deps.onConversationActivityChanged(
      conversationId,
      this.getConversationActivity(conversationId, new Date().toISOString()),
    );
  }
}
