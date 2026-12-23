import { describe, expect, it } from 'vitest';
import { normalizePlanningAgentPlanInput } from '../../src/planning/planning-agent-plan-normalizer.js';

function proposal(subtask: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'plan-1',
    schemaVersion: 9,
    action: 'plan_work_graph',
    workGraph: {
      schemaVersion: 7,
      configurationRevision: 'revision-1',
      reason: 'test',
      subtasks: [{
        id: 'subtask-1',
        title: 'Retrieve',
        goal: 'Retrieve the policy',
        dependencies: [],
        contextRefs: [],
        requiredCapabilities: ['document-processing'],
        deliveryKind: 'report',
        fileOutputs: [],
        acceptance: [],
        riskLevel: 'low',
        ...subtask,
      }],
    },
  };
}

describe('required skills normalization', () => {
  it('fills an empty Skill list for a proposal that predates the field', () => {
    const normalized = normalizePlanningAgentPlanInput(proposal({})) as {
      workGraph: { subtasks: Array<{ requiredSkills: string[] }> };
    };
    expect(normalized.workGraph.subtasks[0]!.requiredSkills).toEqual([]);
  });

  it('keeps the Skills a Planner declared', () => {
    const normalized = normalizePlanningAgentPlanInput(
      proposal({ requiredSkills: ['zhixiang-knowledge'] }),
    ) as { workGraph: { subtasks: Array<{ requiredSkills: string[] }> } };
    expect(normalized.workGraph.subtasks[0]!.requiredSkills).toEqual(['zhixiang-knowledge']);
  });

  it('leaves a proposal without a work graph without a Skill list', () => {
    const normalized = normalizePlanningAgentPlanInput({ id: 'plan-1', action: 'no_action' });
    expect(normalized).not.toHaveProperty('workGraph');
  });
});

describe('misplaced routing fields', () => {
  const planWithGraphLevelFields = (graphLevel: Record<string, unknown>, subtask: Record<string, unknown>) => {
    const base = proposal({}) as { workGraph: Record<string, unknown> };
    return {
      ...base,
      workGraph: {
        ...base.workGraph,
        ...graphLevel,
        subtasks: (base.workGraph.subtasks as Array<Record<string, unknown>>).map(item => ({
          ...item,
          ...subtask,
        })),
      },
    };
  };

  it('moves graph-level routing declarations into every subtask that lacks them', () => {
    // 弱模型常把三个路由字段写到 workGraph 层（2026-12-23 真机实测）：
    // 机械错位由 normalizer 营救，不烧掉修复循环的一次机会。
    const normalized = normalizePlanningAgentPlanInput(planWithGraphLevelFields({
      requiredCapabilities: ['document-processing'],
      requiredSkills: ['zhixiang-knowledge'],
      preferredAgentClassRefs: ['executor-kb'],
    }, {
      requiredCapabilities: undefined,
      requiredSkills: undefined,
      preferredAgentClassRefs: undefined,
    }), { configurationRevision: 'revision-1' }) as {
      workGraph: {
        requiredSkills?: unknown;
        preferredAgentClassRefs?: unknown;
        subtasks: Array<{ requiredSkills?: string[]; preferredAgentClassRefs?: string[] }>;
      };
    };
    expect(normalized.workGraph.requiredSkills).toBeUndefined();
    expect(normalized.workGraph.preferredAgentClassRefs).toBeUndefined();
    for (const subtask of normalized.workGraph.subtasks) {
      expect(subtask.requiredSkills).toEqual(['zhixiang-knowledge']);
      expect(subtask.preferredAgentClassRefs).toEqual(['executor-kb']);
    }
  });

  it('keeps a subtask own declaration over the graph-level one', () => {
    const normalized = normalizePlanningAgentPlanInput(planWithGraphLevelFields({
      requiredSkills: ['graph-level'],
    }, { requiredSkills: ['subtask-own'] }), { configurationRevision: 'revision-1' }) as {
      workGraph: { subtasks: Array<{ requiredSkills?: string[] }> };
    };
    for (const subtask of normalized.workGraph.subtasks) {
      expect(subtask.requiredSkills).toEqual(['subtask-own']);
    }
  });
});
