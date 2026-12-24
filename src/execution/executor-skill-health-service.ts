import type { ControlExecutorStatusProjector } from './control-executor-status-projector.js';

/**
 * 技能包可用性巡检。
 *
 * 技能硬约束在执行层是 fail-closed（attempt 启动前比对必需技能与物化清单），
 * 那是反应式的：每个需要该技能的工序都要撞一次墙才知道包没了。这个服务把
 * 事实提前算出来并落到 Executor 状态投影里，让派发在选择候选时就能跳过
 * 「此刻拿不到该技能包」的角色 —— 该角色对不需要该技能的工序仍然可用。
 *
 * 缺包不是角色级故障：classHealth 不动，只有 missingSkills 变。角色整体
 * 下线会连累它仍然能做的工作。
 */
export interface ExecutorSkillHealthServiceDeps {
  statusProjector: ControlExecutorStatusProjector;
  /**
   * 当前修订里每个启用的 Executor 及其绑定的技能名。
   */
  listExecutors(): Promise<{
    revisionId: string;
    executors: Array<{ agentClassRef: string; skills: readonly string[] }>;
  }>;
  /**
   * 解析技能包。解析不到的（未安装、名称写错、不可读）静默缺席 —— 缺席的
   * 名字就是缺失的技能。
   */
  resolveSkillPackages(names: readonly string[]): Promise<ReadonlyArray<{ name: string }>>;
  /** 同一修订内的最短巡检间隔，避免每个规划回合都碰磁盘。 */
  minIntervalMs?: number;
  now?(): Date;
}

export interface ExecutorSkillHealthReport {
  revisionId: string;
  checked: string[];
  missingSkills: Record<string, string[]>;
  skipped?: boolean;
}

export class ExecutorSkillHealthService {
  private readonly lastCheckedAt = new Map<string, number>();
  private readonly inFlight = new Map<string, Promise<ExecutorSkillHealthReport>>();

  constructor(private readonly deps: ExecutorSkillHealthServiceDeps) {}

  async refresh(): Promise<ExecutorSkillHealthReport> {
    const snapshot = await this.deps.listExecutors();
    const revisionId = snapshot.revisionId;
    const existing = this.inFlight.get(revisionId);
    if (existing) return existing;
    const run = this.run(snapshot).finally(() => this.inFlight.delete(revisionId));
    this.inFlight.set(revisionId, run);
    return run;
  }

  private async run(snapshot: {
    revisionId: string;
    executors: Array<{ agentClassRef: string; skills: readonly string[] }>;
  }): Promise<ExecutorSkillHealthReport> {
    const now = this.deps.now?.() ?? new Date();
    const minIntervalMs = this.deps.minIntervalMs ?? 60_000;
    const last = this.lastCheckedAt.get(snapshot.revisionId);
    if (last !== undefined && now.getTime() - last < minIntervalMs) {
      return { revisionId: snapshot.revisionId, checked: [], missingSkills: {}, skipped: true };
    }
    const missingSkills: Record<string, string[]> = {};
    const checked: string[] = [];
    for (const executor of snapshot.executors) {
      if (executor.skills.length === 0) continue;
      let resolved: ReadonlyArray<{ name: string }> = [];
      try {
        resolved = await this.deps.resolveSkillPackages(executor.skills);
      } catch {
        // 解析器整体不可用时不宣称任何技能缺失：宁可让执行层 fail-closed
        // 报精确原因，也不要把一次巡检失败写成「包没了」。
        continue;
      }
      const available = new Set(resolved.map(pkg => pkg.name));
      const missing = executor.skills.filter(name => !available.has(name)).sort();
      checked.push(executor.agentClassRef);
      if (missing.length > 0) missingSkills[executor.agentClassRef] = missing;
      this.deps.statusProjector.recordSkillHealth({
        agentClassName: executor.agentClassRef,
        configurationRevision: snapshot.revisionId,
        missingSkills: missing,
        checkedAt: now.toISOString(),
      });
    }
    this.lastCheckedAt.set(snapshot.revisionId, now.getTime());
    return { revisionId: snapshot.revisionId, checked, missingSkills };
  }
}
