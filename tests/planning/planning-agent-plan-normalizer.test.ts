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
