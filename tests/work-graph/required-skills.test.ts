import { describe, expect, it } from 'vitest';
import { validateWorkGraph } from '../../src/work-graph/validation.js';
import { singleSubtaskWorkGraph } from '../support/planning-agent-plans.js';

describe('required Skill graph invariants', () => {
  it('accepts a unique Skill name', () => {
    const graph = singleSubtaskWorkGraph({ goal: 'retrieve' });
    graph.subtasks[0]!.requiredSkills = ['zhixiang-knowledge'];
    expect(validateWorkGraph(graph)).toEqual([]);
  });

  it('accepts a subtask that declares no Skill', () => {
    const graph = singleSubtaskWorkGraph({ goal: 'write' });
    expect(validateWorkGraph(graph)).toEqual([]);
    graph.subtasks[0]!.requiredSkills = [];
    expect(validateWorkGraph(graph)).toEqual([]);
  });

  it('rejects a duplicated Skill declaration', () => {
    const graph = singleSubtaskWorkGraph({ goal: 'retrieve' });
    graph.subtasks[0]!.requiredSkills = ['zhixiang-knowledge', 'zhixiang-knowledge'];
    expect(validateWorkGraph(graph)).toContainEqual(expect.objectContaining({ code: 'required_skills_invalid' }));
  });

  it.each(['Zhixiang', '知享', 'zhixiang knowledge', 'zhixiang_knowledge', ''])(
    'rejects a malformed Skill name %j',
    (name) => {
      const graph = singleSubtaskWorkGraph({ goal: 'retrieve' });
      graph.subtasks[0]!.requiredSkills = [name];
      expect(validateWorkGraph(graph)).toContainEqual(expect.objectContaining({ code: 'required_skills_invalid' }));
    },
  );

  it('rejects more than eight declared Skills', () => {
    const graph = singleSubtaskWorkGraph({ goal: 'retrieve' });
    graph.subtasks[0]!.requiredSkills = Array.from({ length: 9 }, (_, index) => `skill-${index}`);
    expect(validateWorkGraph(graph)).toContainEqual(expect.objectContaining({ code: 'required_skills_invalid' }));
  });
});
