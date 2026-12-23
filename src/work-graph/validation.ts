import type { ContextRef, WorkGraphProposal, WorkGraphSubtask } from './types.js';
import { isValidFileOutput } from './file-outputs.js';
import { SKILL_NAME_PATTERN } from '../routing/types.js';

export const WORK_GRAPH_KEY_PATTERN = /^[a-z][a-z0-9_-]{0,63}$/;

export type WorkGraphViolationCode =
  | 'acceptance_count_invalid'
  | 'attachment_reference_invalid'
  | 'dependency_cycle'
  | 'dependency_items_count_invalid'
  | 'description_invalid'
  | 'duplicate_acceptance_key'
  | 'duplicate_context_ref'
  | 'duplicate_dependency'
  | 'duplicate_dependency_item_key'
  | 'duplicate_subtask_id'
  | 'empty_subtask_id'
  | 'empty_work_graph'
  | 'evidence_requirements_count_invalid'
  | 'file_outputs_invalid'
  | 'invalid_key'
  | 'mergeable_same_agent_chain'
  | 'missing_entry_node'
  | 'preferred_agent_class_refs_invalid'
  | 'required_skills_invalid'
  | 'self_dependency'
  | 'too_many_context_refs'
  | 'unknown_dependency'
  | 'workspace_effect_invalid';

export interface WorkGraphViolation {
  code: WorkGraphViolationCode;
  subtaskIds: string[];
  path: string;
  message: string;
}

/** Pure v7 structural and contract validation shared by Planner, Kernel and Runtime. */
export function validateWorkGraph(graph: Pick<WorkGraphProposal, 'subtasks'>): WorkGraphViolation[] {
  const violations: WorkGraphViolation[] = [];
  if (graph.subtasks.length === 0) {
    violations.push(violation('empty_work_graph', [], 'subtasks', 'work graph has no subtasks'));
  }

  const subtasksById = new Map<string, WorkGraphSubtask>();
  for (const [index, subtask] of graph.subtasks.entries()) {
    const path = `subtasks.${index}`;
    if (!subtask.id.trim()) {
      violations.push(violation('empty_subtask_id', [], `${path}.id`, 'work graph contains an empty subtask id'));
    } else if (subtasksById.has(subtask.id)) {
      violations.push(violation('duplicate_subtask_id', [subtask.id], `${path}.id`, `work graph repeats subtask id ${subtask.id}`));
    } else {
      subtasksById.set(subtask.id, subtask);
    }
    validateSubtaskContract(subtask, index, violations);
  }

  const dependencyGraph = new Map<string, string[]>();
  for (const [index, subtask] of graph.subtasks.entries()) {
    const known: string[] = [];
    const seen = new Set<string>();
    for (const [dependencyIndex, dependency] of subtask.dependencies.entries()) {
      const path = `subtasks.${index}.dependencies.${dependencyIndex}.fromSubtaskId`;
      const dependencyId = dependency.fromSubtaskId;
      if (seen.has(dependencyId)) {
        violations.push(violation('duplicate_dependency', [subtask.id, dependencyId], path, `subtask ${subtask.id} repeats dependency ${dependencyId}`));
        continue;
      }
      seen.add(dependencyId);
      if (dependencyId === subtask.id) {
        violations.push(violation('self_dependency', [subtask.id], path, `subtask ${subtask.id} depends on itself`));
      } else if (!subtasksById.has(dependencyId)) {
        violations.push(violation('unknown_dependency', [subtask.id, dependencyId], path, `subtask ${subtask.id} depends on unknown subtask ${dependencyId}`));
      } else {
        known.push(dependencyId);
        if (dependency.requiredItems.some(item => item.type === 'artifact')
          && subtasksById.get(dependencyId)?.fileOutputs?.length === 0) {
          violations.push(violation('file_outputs_invalid', [dependencyId, subtask.id], path,
            'artifact handoff requires fileOutputs on the producing subtask'));
        }
      }
    }
    dependencyGraph.set(subtask.id, known);
  }

  if (graph.subtasks.length > 0 && graph.subtasks.every(subtask => subtask.dependencies.length > 0)) {
    violations.push(violation('missing_entry_node', [], 'subtasks', 'work graph has no dependency-free entry subtask'));
  }
  if (containsCycle(dependencyGraph)) {
    violations.push(violation('dependency_cycle', [], 'subtasks', 'work graph contains a dependency cycle'));
  }

  return violations.sort(compareViolations);
}

function validateSubtaskContract(
  subtask: WorkGraphSubtask,
  index: number,
  violations: WorkGraphViolation[],
): void {
  const base = `subtasks.${index}`;
  if (subtask.workspaceEffect !== undefined && !['read_only', 'write', 'unknown'].includes(subtask.workspaceEffect)) {
    violations.push(violation('workspace_effect_invalid', [subtask.id], `${base}.workspaceEffect`, 'Invalid node Workspace effect'));
  }
  if (subtask.fileOutputs !== undefined) {
    const outputs = subtask.fileOutputs;
    if (outputs.length > 100 || outputs.some(path => !isValidFileOutput(path))
      || new Set(outputs).size !== outputs.length
      || (outputs.length === 0 && subtask.requiredCapabilities.some(capability =>
        capability === 'image-generation' || capability === 'image-editing'))) {
      violations.push(violation('file_outputs_invalid', [subtask.id], `${base}.fileOutputs`,
        'fileOutputs must contain unique safe relative paths; image tasks require file delivery'));
    }
  }
  if (subtask.requiredSkills !== undefined) {
    const skills = subtask.requiredSkills;
    if (skills.length > 8
      || skills.some(name => !SKILL_NAME_PATTERN.test(name))
      || new Set(skills).size !== skills.length) {
      violations.push(violation('required_skills_invalid', [subtask.id], `${base}.requiredSkills`,
        'requiredSkills must contain unique Skill names (lowercase letters, digits and hyphens)'));
    }
  }
  if (subtask.preferredAgentClassRefs !== undefined) {
    const refs = subtask.preferredAgentClassRefs;
    if (refs.length > 8
      || refs.some(ref => ref.trim().length === 0 || ref.length > 64)
      || new Set(refs).size !== refs.length) {
      violations.push(violation('preferred_agent_class_refs_invalid', [subtask.id], `${base}.preferredAgentClassRefs`,
        'preferredAgentClassRefs must contain unique AgentClass ids (at most 8, each 1-64 characters)'));
    }
  }
  if (subtask.contextRefs.length > 12) {
    violations.push(violation('too_many_context_refs', [subtask.id], `${base}.contextRefs`, `subtask ${subtask.id} has more than 12 context refs`));
  }
  const contextKeys = new Set<string>();
  for (const [refIndex, ref] of subtask.contextRefs.entries()) {
    const key = contextRefKey(ref);
    if (contextKeys.has(key)) {
      violations.push(violation('duplicate_context_ref', [subtask.id], `${base}.contextRefs.${refIndex}`, `subtask ${subtask.id} repeats context ref ${key}`));
    }
    contextKeys.add(key);
  }

  for (const [dependencyIndex, dependency] of subtask.dependencies.entries()) {
    const path = `${base}.dependencies.${dependencyIndex}.requiredItems`;
    if (dependency.requiredItems.length < 1 || dependency.requiredItems.length > 12) {
      violations.push(violation('dependency_items_count_invalid', [subtask.id, dependency.fromSubtaskId], path, `dependency ${dependency.fromSubtaskId} -> ${subtask.id} must require 1 to 12 items`));
    }
    validateKeyedDescriptions(dependency.requiredItems, path, subtask.id, 'dependency', violations);
  }

  if (subtask.acceptance.length < 1 || subtask.acceptance.length > 12) {
    violations.push(violation('acceptance_count_invalid', [subtask.id], `${base}.acceptance`, `subtask ${subtask.id} must declare 1 to 12 acceptance criteria`));
  }
  validateKeyedDescriptions(subtask.acceptance, `${base}.acceptance`, subtask.id, 'acceptance', violations);
  for (const [acceptanceIndex, acceptance] of subtask.acceptance.entries()) {
    if (acceptance.requiredEvidence.length > 4) {
      violations.push(violation('evidence_requirements_count_invalid', [subtask.id], `${base}.acceptance.${acceptanceIndex}.requiredEvidence`, `acceptance ${acceptance.key} may require at most 4 evidence kinds`));
    }
  }
}

function validateKeyedDescriptions(
  values: Array<{ key: string; description: string }>,
  path: string,
  subtaskId: string,
  scope: 'dependency' | 'acceptance',
  violations: WorkGraphViolation[],
): void {
  const seen = new Set<string>();
  for (const [index, value] of values.entries()) {
    if (!WORK_GRAPH_KEY_PATTERN.test(value.key)) {
      violations.push(violation('invalid_key', [subtaskId], `${path}.${index}.key`, `${scope} key ${value.key || '(empty)'} is invalid`));
    }
    if (seen.has(value.key)) {
      const code = scope === 'dependency' ? 'duplicate_dependency_item_key' : 'duplicate_acceptance_key';
      violations.push(violation(code, [subtaskId], `${path}.${index}.key`, `${scope} key ${value.key} is duplicated`));
    }
    seen.add(value.key);
    if (!value.description.trim() || value.description.length > 500) {
      violations.push(violation('description_invalid', [subtaskId], `${path}.${index}.description`, `${scope} description must contain 1 to 500 characters`));
    }
  }
}

export function contextRefKey(ref: ContextRef): string {
  switch (ref.kind) {
    case 'current_user_input': return ref.kind;
    case 'interaction': return `${ref.kind}:${ref.interactionId}:${ref.side}`;
    case 'attachment': return `${ref.kind}:${ref.attachmentId}`;
    case 'artifact': return `${ref.kind}:${ref.artifactId}`;
    case 'task_resource': return `${ref.kind}:${ref.locator}`;
    case 'task_evidence': return `${ref.kind}:${ref.evidenceId}`;
    case 'memory': return `${ref.kind}:${ref.memoryId}:${ref.revision ?? 'legacy'}`;
    default: {
      // Persisted pre-schema-59 payloads can still carry a retired kind. Fail
      // closed instead of returning an undefined key that would be treated as
      // an eligible reference.
      throw new Error(`context_ref_not_supported: ${(ref as { kind?: unknown }).kind as string}`);
    }
  }
}

function violation(code: WorkGraphViolationCode, subtaskIds: string[], path: string, message: string): WorkGraphViolation {
  return { code, subtaskIds, path, message };
}

function compareViolations(left: WorkGraphViolation, right: WorkGraphViolation): number {
  return left.code.localeCompare(right.code)
    || left.path.localeCompare(right.path)
    || left.subtaskIds.join('\u0000').localeCompare(right.subtaskIds.join('\u0000'));
}

function containsCycle(graph: Map<string, string[]>): boolean {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    if ((graph.get(id) ?? []).some(visit)) return true;
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  return [...graph.keys()].some(visit);
}
