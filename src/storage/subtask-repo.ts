import type Database from 'better-sqlite3';
import type { AgentClassRiskLevel, Subtask, SubtaskStatus } from '../core/types.js';
import type { ContextRef, WorkGraphAcceptanceCriterion, WorkGraphDependency } from '../work-graph/index.js';

export type TimelineSubtaskRecord = Pick<Subtask, 'id' | 'taskId' | 'title' | 'status'> & {
  dependencies: Array<Pick<WorkGraphDependency, 'fromSubtaskId'>>;
  executorBindings: Array<Pick<Subtask['executorBindings'][number], 'agentClassRef'>>;
};

interface SubtaskRow {
  id: string;
  task_id: string;
  graph_revision: number;
  generation_id: string;
  title: string;
  goal: string;
  status: SubtaskStatus;
  dependencies_json: string;
  context_refs_json: string;
  required_capabilities_json: string;
  required_skills_json: string | null;
  executor_bindings_json: string;
  delivery_kind: Subtask['deliveryKind'];
  file_outputs_json: string | null;
  workspace_effect: Subtask['workspaceEffect'] | null;
  acceptance_json: string;
  artifacts_json: string;
  verification_json: string;
  risk_level: AgentClassRiskLevel;
  result: string;
  error: string | null;
  created_at: string;
  updated_at: string;
}

function parseList(value: string): string[] {
  return JSON.parse(value || '[]') as string[];
}

function parseJson<T>(value: string, fallback: T): T {
  return JSON.parse(value || JSON.stringify(fallback)) as T;
}

function rowToSubtask(row: SubtaskRow): Subtask {
  return {
    id: row.id,
    taskId: row.task_id,
    graphRevision: row.graph_revision,
    generationId: row.generation_id,
    title: row.title,
    goal: row.goal,
    status: row.status,
    dependencies: parseJson<WorkGraphDependency[]>(row.dependencies_json, []),
    contextRefs: parseJson<ContextRef[]>(row.context_refs_json, []),
    requiredCapabilities: parseList(row.required_capabilities_json),
    ...(row.required_skills_json === null ? {} : { requiredSkills: parseList(row.required_skills_json) }),
    executorBindings: parseJson(row.executor_bindings_json, []),
    deliveryKind: row.delivery_kind,
    ...(row.workspace_effect == null ? {} : { workspaceEffect: row.workspace_effect }),
    ...(row.file_outputs_json === null ? {} : { fileOutputs: JSON.parse(row.file_outputs_json) as string[] }),
    acceptance: parseJson<WorkGraphAcceptanceCriterion[]>(row.acceptance_json, []),
    riskLevel: row.risk_level,
    result: row.result,
    artifacts: parseList(row.artifacts_json),
    verification: parseJson(row.verification_json, { warnings: [], completionSchemaVersion: null }),
    error: row.error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SubtaskRepo {
  constructor(private readonly db: Database.Database) {}

  upsert(subtask: Subtask): void {
    const graphRevision = this.db.prepare(`
      SELECT generation_id, configuration_revision
      FROM work_graph_revisions
      WHERE task_id = ? AND revision = ?
    `).get(subtask.taskId, subtask.graphRevision) as {
      generation_id: string;
      configuration_revision: string;
    } | undefined;
    if (!graphRevision) {
      throw new Error(
        `Subtask Work Graph revision does not exist: ${subtask.taskId}/${subtask.graphRevision}`,
      );
    }
    if (graphRevision.generation_id !== subtask.generationId) {
      throw new Error(`Subtask generation mismatch: ${subtask.id}`);
    }
    if (subtask.executorBindings.some(
      binding => binding.configurationRevision !== graphRevision.configuration_revision,
    )) {
      throw new Error(`Subtask binding revision mismatch: ${subtask.id}`);
    }
    const now = new Date().toISOString();
    this.db.prepare(`
      INSERT INTO subtasks (
        id, task_id, graph_revision, generation_id, title, goal, status, dependencies_json, context_refs_json, required_capabilities_json,
        required_skills_json, executor_bindings_json, delivery_kind, file_outputs_json, workspace_effect, acceptance_json,
        risk_level, result, artifacts_json, verification_json, error, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        goal = excluded.goal,
        status = excluded.status,
        dependencies_json = excluded.dependencies_json,
        context_refs_json = excluded.context_refs_json,
        required_capabilities_json = excluded.required_capabilities_json,
        required_skills_json = excluded.required_skills_json,
        executor_bindings_json = excluded.executor_bindings_json,
        delivery_kind = excluded.delivery_kind,
        file_outputs_json = excluded.file_outputs_json,
        workspace_effect = excluded.workspace_effect,
        acceptance_json = excluded.acceptance_json,
        risk_level = excluded.risk_level,
        result = excluded.result,
        artifacts_json = excluded.artifacts_json,
        verification_json = excluded.verification_json,
        error = excluded.error,
        updated_at = excluded.updated_at
    `).run(
      subtask.id,
      subtask.taskId,
      subtask.graphRevision,
      subtask.generationId,
      subtask.title,
      subtask.goal,
      subtask.status,
      JSON.stringify(subtask.dependencies),
      JSON.stringify(subtask.contextRefs),
      JSON.stringify(subtask.requiredCapabilities),
      subtask.requiredSkills === undefined ? null : JSON.stringify(subtask.requiredSkills),
      JSON.stringify(subtask.executorBindings),
      subtask.deliveryKind,
      subtask.fileOutputs === undefined ? null : JSON.stringify(subtask.fileOutputs),
      subtask.workspaceEffect ?? null,
      JSON.stringify(subtask.acceptance),
      subtask.riskLevel,
      subtask.result,
      JSON.stringify(subtask.artifacts),
      JSON.stringify(subtask.verification),
      subtask.error,
      subtask.createdAt || now,
      now,
    );
  }

  listByTask(taskId: string): Subtask[] {
    const rows = this.db.prepare('SELECT * FROM subtasks WHERE task_id = ? ORDER BY created_at ASC').all(taskId) as SubtaskRow[];
    return rows.map(rowToSubtask);
  }

  listByTasks(taskIds: readonly string[]): Subtask[] {
    if (!taskIds.length) return [];
    if (taskIds.length > 100) throw new Error('timeline_task_limit');
    return (this.db.prepare(`SELECT * FROM subtasks WHERE task_id IN (${taskIds.map(() => '?').join(',')})
      ORDER BY created_at ASC`).all(...taskIds) as SubtaskRow[]).map(rowToSubtask);
  }

  listTimelineByTasks(taskIds: readonly string[]): TimelineSubtaskRecord[] {
    if (!taskIds.length) return [];
    if (taskIds.length > 100) throw new Error('timeline_task_limit');
    const rows = this.db.prepare(`
      SELECT id, task_id, title, status,
        (SELECT json_group_array(json_object('fromSubtaskId', json_extract(value, '$.fromSubtaskId')))
         FROM json_each(COALESCE(NULLIF(dependencies_json, ''), '[]'))) AS dependencies_json,
        json_extract(COALESCE(NULLIF(executor_bindings_json, ''), '[]'), '$[0].agentClassRef') AS agent_class_ref
      FROM subtasks
      WHERE task_id IN (${taskIds.map(() => '?').join(',')})
      ORDER BY created_at ASC
    `).all(...taskIds) as Array<Pick<SubtaskRow, 'id' | 'task_id' | 'title' | 'status' | 'dependencies_json'> & {
      agent_class_ref: string | null;
    }>;
    return rows.map(row => ({
      id: row.id,
      taskId: row.task_id,
      title: row.title,
      status: row.status,
      dependencies: JSON.parse(row.dependencies_json) as TimelineSubtaskRecord['dependencies'],
      executorBindings: row.agent_class_ref == null ? [] : [{ agentClassRef: row.agent_class_ref }],
    }));
  }

  listActiveByTask(taskId: string): Subtask[] {
    const rows = this.db.prepare(`
      SELECT subtask.*
      FROM subtasks subtask
      JOIN work_graph_revisions revision
        ON revision.task_id = subtask.task_id
       AND revision.revision = subtask.graph_revision
      WHERE subtask.task_id = ? AND revision.status = 'active'
      ORDER BY subtask.created_at ASC
    `).all(taskId) as SubtaskRow[];
    return rows.map(rowToSubtask);
  }

  listTaskIds(): string[] {
    const rows = this.db.prepare('SELECT DISTINCT task_id FROM subtasks ORDER BY task_id ASC').all() as Array<{ task_id: string }>;
    return rows.map(row => row.task_id);
  }

  findById(id: string): Subtask | null {
    const row = this.db.prepare('SELECT * FROM subtasks WHERE id = ?').get(id) as SubtaskRow | undefined;
    return row ? rowToSubtask(row) : null;
  }

  updateStatus(id: string, status: SubtaskStatus, changes: {
    result?: string;
    artifacts?: string[];
    verification?: Subtask['verification'];
    error?: string | null;
  } = {}): void {
    const now = new Date().toISOString();
    const hasError = Object.prototype.hasOwnProperty.call(changes, 'error');
    this.db.prepare(`
      UPDATE subtasks
      SET status = ?,
          result = COALESCE(?, result),
          artifacts_json = COALESCE(?, artifacts_json),
          verification_json = COALESCE(?, verification_json),
          error = CASE WHEN ? THEN ? ELSE error END,
          updated_at = ?
      WHERE id = ?
    `).run(
      status,
      changes.result ?? null,
      changes.artifacts ? JSON.stringify(changes.artifacts) : null,
      changes.verification ? JSON.stringify(changes.verification) : null,
      hasError ? 1 : 0,
      changes.error ?? null,
      now,
      id,
    );
  }

  deleteByTask(taskId: string): void {
    this.db.prepare('DELETE FROM subtasks WHERE task_id = ?').run(taskId);
  }
}
