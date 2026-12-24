import { describe, expect, it, vi } from 'vitest';
import { ExecutorSkillHealthService } from '../../src/execution/executor-skill-health-service.js';

function projector() {
  return { recordSkillHealth: vi.fn() } as never;
}

describe('ExecutorSkillHealthService', () => {
  it('records the bound skills that cannot be resolved', async () => {
    const statusProjector = projector();
    const service = new ExecutorSkillHealthService({
      statusProjector,
      listExecutors: async () => ({
        revisionId: 'revision-1',
        executors: [
          { agentClassRef: 'executor-kb', skills: ['zhixiang-knowledge', 'pdf-extraction'] },
          { agentClassRef: 'executor-general', skills: [] },
        ],
      }),
      resolveSkillPackages: async names => names
        .filter(name => name === 'zhixiang-knowledge')
        .map(name => ({ name })),
    });

    const report = await service.refresh();
    expect(report.missingSkills).toEqual({ 'executor-kb': ['pdf-extraction'] });
    expect(statusProjector.recordSkillHealth).toHaveBeenCalledWith(expect.objectContaining({
      agentClassName: 'executor-kb',
      configurationRevision: 'revision-1',
      missingSkills: ['pdf-extraction'],
    }));
  });

  it('claims nothing is missing when the resolver itself fails', async () => {
    const statusProjector = projector();
    const service = new ExecutorSkillHealthService({
      statusProjector,
      listExecutors: async () => ({
        revisionId: 'revision-1',
        executors: [{ agentClassRef: 'executor-kb', skills: ['zhixiang-knowledge'] }],
      }),
      resolveSkillPackages: async () => { throw new Error('resolver offline'); },
    });

    const report = await service.refresh();
    // 巡检失败不等于包没了：执行层 fail-closed 会报精确原因。
    expect(report.missingSkills).toEqual({});
    expect(statusProjector.recordSkillHealth).not.toHaveBeenCalled();
  });

  it('throttles repeated checks within the same revision', async () => {
    const resolveSkillPackages = vi.fn(async (names: readonly string[]) => names.map(name => ({ name })));
    const service = new ExecutorSkillHealthService({
      statusProjector: projector(),
      listExecutors: async () => ({
        revisionId: 'revision-1',
        executors: [{ agentClassRef: 'executor-kb', skills: ['zhixiang-knowledge'] }],
      }),
      resolveSkillPackages,
      minIntervalMs: 60_000,
    });

    await service.refresh();
    const second = await service.refresh();
    expect(second.skipped).toBe(true);
    expect(resolveSkillPackages).toHaveBeenCalledTimes(1);
  });
});
