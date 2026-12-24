import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { CURRENT_SCHEMA_VERSION, initializeDatabaseSchema, prepareDatabaseSchema } from '../../src/storage/schema.js';

// Schema 68 widens task_operation_results.outcome with `repair_pending`, which
// the Runtime already writes when a service verification failure is repairable.
// The installed account database must survive that widening in place.
const OLD_TABLE = `CREATE TABLE task_operation_results (
  task_id TEXT NOT NULL,
  operation_key TEXT NOT NULL,
  operation_kind TEXT NOT NULL CHECK (operation_kind IN (
    'execution', 'integration', 'delivery', 'safety_report', 'service'
  )),
  outcome TEXT NOT NULL CHECK (outcome IN ('success', 'definite_failure', 'unknown')),
  reason_code TEXT,
  message TEXT NOT NULL DEFAULT '',
  evidence_refs_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (task_id, operation_key),
  FOREIGN KEY (task_id) REFERENCES tasks(id)
)`;

// Schema 69 adds `subtasks.required_skills_json`: the Skills a Planner
// declared for the subtask. Older rows mean "this subtask required no Skill".
const OLD_SUBTASKS = `CREATE TABLE subtasks (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  title TEXT NOT NULL,
  goal TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'created',
  dependencies_json TEXT NOT NULL DEFAULT '[]',
  context_refs_json TEXT NOT NULL DEFAULT '[]',
  required_capabilities_json TEXT NOT NULL,
  executor_bindings_json TEXT NOT NULL,
  delivery_kind TEXT NOT NULL DEFAULT 'report' CHECK(delivery_kind IN ('edit', 'report')),
  file_outputs_json TEXT,
  acceptance_json TEXT NOT NULL DEFAULT '[]',
  risk_level TEXT NOT NULL DEFAULT 'medium',
  result TEXT NOT NULL DEFAULT '',
  artifacts_json TEXT NOT NULL DEFAULT '[]',
  verification_json TEXT NOT NULL DEFAULT '{}',
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL, graph_revision INTEGER, generation_id TEXT,
  workspace_effect TEXT CHECK(workspace_effect IN ('read_only','write','unknown')),
  FOREIGN KEY (task_id) REFERENCES tasks(id)
)`;

function schema67(): Database.Database {
  const db = new Database(':memory:');
  db.pragma('foreign_keys = OFF');
  initializeDatabaseSchema(db);
  db.exec('DROP TABLE task_operation_results');
  db.exec(OLD_TABLE);
  // Dropping a table takes its indexes and triggers with it; keep them so the
  // simulated older file has the same shape a real one would have.
  const subtaskIndexes = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name='subtasks' AND sql IS NOT NULL",
  ).all() as Array<{ sql: string }>;
  const subtaskTriggers = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type='trigger' AND tbl_name='subtasks' AND sql IS NOT NULL",
  ).all() as Array<{ sql: string }>;
  db.exec('DROP TABLE subtasks');
  db.exec(OLD_SUBTASKS);
  for (const index of subtaskIndexes) db.exec(index.sql);
  for (const trigger of subtaskTriggers) db.exec(trigger.sql);
  db.prepare('UPDATE schema_version SET version = 67').run();
  db.prepare("INSERT INTO tasks (id, title, created_at, updated_at) VALUES ('task', 'Task', 'now', 'now')").run();
  db.prepare(`INSERT INTO task_operation_results
    (task_id, operation_key, operation_kind, outcome, reason_code, message, evidence_refs_json, updated_at)
    VALUES ('task', 'execution:1', 'execution', 'success', NULL, 'done', '[]', 'now')`).run();
  db.prepare(`INSERT INTO subtasks
    (id, task_id, title, goal, required_capabilities_json, executor_bindings_json, created_at, updated_at)
    VALUES ('subtask', 'task', 'Subtask', 'Goal', '["workspace-engineering"]', '[]', 'now', 'now')`).run();
  return db;
}

describe('schema 67 -> 68 -> 69 upgrade', () => {
  it('rebuilds the operation result table in place and keeps existing rows', () => {
    const db = schema67();
    try {
      expect(prepareDatabaseSchema(db)).toBe('upgraded');
      expect(db.prepare('SELECT version FROM schema_version').get()).toEqual({ version: CURRENT_SCHEMA_VERSION });
      expect(db.prepare("SELECT outcome, message FROM task_operation_results WHERE operation_key='execution:1'").get())
        .toEqual({ outcome: 'success', message: 'done' });
      // The widened constraint is the whole point: the repair path can now persist.
      db.prepare(`INSERT INTO task_operation_results
        (task_id, operation_key, operation_kind, outcome, reason_code, message, evidence_refs_json, updated_at)
        VALUES ('task', 'service:1', 'service', 'repair_pending', 'service_start_failed', 'retry', '[]', 'now')`).run();
      expect(prepareDatabaseSchema(db)).toBe('current');
    } finally { db.close(); }
  });

  it('adds the required skills column in place and keeps existing subtask rows', () => {
    const db = schema67();
    try {
      expect(prepareDatabaseSchema(db)).toBe('upgraded');
      expect(db.prepare('SELECT version FROM schema_version').get()).toEqual({ version: CURRENT_SCHEMA_VERSION });
      // The old row survives with the new column empty: a graph authorized
      // before the field existed required no Skill.
      expect(db.prepare("SELECT id, required_capabilities_json, required_skills_json FROM subtasks WHERE id='subtask'").get())
        .toEqual({ id: 'subtask', required_capabilities_json: '["workspace-engineering"]', required_skills_json: null });
      // The new column is writable and the rebuilt table keeps its triggers.
      db.prepare("UPDATE subtasks SET required_skills_json = '[\"zhixiang-knowledge\"]' WHERE id='subtask'").run();
      expect(db.prepare("SELECT required_skills_json FROM subtasks WHERE id='subtask'").get())
        .toEqual({ required_skills_json: '["zhixiang-knowledge"]' });
    } finally { db.close(); }
  });

  it('refuses an older schema it has no upgrade for', () => {
    const db = schema67();
    try {
      db.prepare('UPDATE schema_version SET version = 66').run();
      expect(() => prepareDatabaseSchema(db)).toThrow(/refuses legacy SQLite schema 66/u);
    } finally { db.close(); }
  });

  it('creates an empty database with the current version', () => {
    const db = new Database(':memory:');
    try {
      expect(prepareDatabaseSchema(db)).toBe('created');
      expect(db.prepare('SELECT version FROM schema_version').get()).toEqual({ version: CURRENT_SCHEMA_VERSION });
    } finally { db.close(); }
  });
});

/**
 * Schema 69 adds skill-aware routing: `subtasks.required_skills_json` records
 * the skills a Subtask requires its Executor to carry. The column is additive,
 * so an installed database must gain it in place and keep its rows.
 */
describe('schema 68 -> 69 upgrade', () => {
  function schema68(): Database.Database {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    initializeDatabaseSchema(db);
    db.exec('ALTER TABLE subtasks DROP COLUMN required_skills_json');
    db.prepare('UPDATE schema_version SET version = 68').run();
    db.prepare("INSERT INTO tasks (id, title, created_at, updated_at) VALUES ('task', 'Task', 'now', 'now')").run();
    db.prepare(`INSERT INTO subtasks
      (id, task_id, title, goal, required_capabilities_json, executor_bindings_json, acceptance_json, created_at, updated_at)
      VALUES ('subtask', 'task', 'Subtask', 'Do work', '[]', '[]', '[]', 'now', 'now')`).run();
    return db;
  }

  it('adds the required skills column in place and keeps existing rows', () => {
    const db = schema68();
    try {
      expect(prepareDatabaseSchema(db)).toBe('upgraded');
      expect(db.prepare('SELECT version FROM schema_version').get()).toEqual({ version: CURRENT_SCHEMA_VERSION });
      const columns = db.prepare('PRAGMA table_info(subtasks)').all() as Array<{ name: string }>;
      expect(columns.some(column => column.name === 'required_skills_json')).toBe(true);
      expect(db.prepare('SELECT id, goal FROM subtasks').get()).toEqual({ id: 'subtask', goal: 'Do work' });
      // Historical rows stay unconstrained: a missing value means no skill requirement.
      const row = db.prepare('SELECT required_skills_json FROM subtasks WHERE id = ?').get('subtask') as { required_skills_json: string | null };
      expect(row.required_skills_json).toBeNull();
    } finally { db.close(); }
  });

  it('walks a 67 database through both upgrade steps', () => {
    const db = schema67();
    try {
      expect(prepareDatabaseSchema(db)).toBe('upgraded');
      expect(db.prepare('SELECT version FROM schema_version').get()).toEqual({ version: CURRENT_SCHEMA_VERSION });
      const columns = db.prepare('PRAGMA table_info(subtasks)').all() as Array<{ name: string }>;
      expect(columns.some(column => column.name === 'required_skills_json')).toBe(true);
    } finally { db.close(); }
  });
});

/**
 * Schema 70 adds Executor skill-package availability:
 * `executor_status.missing_skills_json` records the Skill packages an Executor
 * is bound to but cannot resolve right now. The column is additive, so an
 * installed database must gain it in place and keep its rows.
 */
describe('schema 69 -> 70 upgrade', () => {
  function schema69(): Database.Database {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = OFF');
    initializeDatabaseSchema(db);
    db.exec('ALTER TABLE executor_status DROP COLUMN missing_skills_json');
    db.prepare('UPDATE schema_version SET version = 69').run();
    db.prepare(`INSERT INTO executor_status
      (agent_class_name, configuration_revision, class_health, recent_attempts_json, recent_recovery_checks_json, updated_at)
      VALUES ('executor-a', 'revision-1', 'healthy', '[]', '[]', 'now')`).run();
    return db;
  }

  it('adds the missing skills column in place and keeps existing rows', () => {
    const db = schema69();
    try {
      expect(prepareDatabaseSchema(db)).toBe('upgraded');
      expect(db.prepare('SELECT version FROM schema_version').get()).toEqual({ version: CURRENT_SCHEMA_VERSION });
      const columns = db.prepare('PRAGMA table_info(executor_status)').all() as Array<{ name: string }>;
      expect(columns.some(column => column.name === 'missing_skills_json')).toBe(true);
      const row = db.prepare(
        'SELECT agent_class_name, class_health, missing_skills_json FROM executor_status',
      ).get();
      expect(row).toEqual({
        agent_class_name: 'executor-a',
        class_health: 'healthy',
        missing_skills_json: '[]',
      });
      db.prepare("UPDATE executor_status SET missing_skills_json = '[\"zhixiang-knowledge\"]'").run();
      expect(db.prepare('SELECT missing_skills_json FROM executor_status').get())
        .toEqual({ missing_skills_json: '["zhixiang-knowledge"]' });
    } finally { db.close(); }
  });

  it('walks a 67 database through every upgrade step', () => {
    const db = schema67();
    try {
      expect(prepareDatabaseSchema(db)).toBe('upgraded');
      expect(db.prepare('SELECT version FROM schema_version').get()).toEqual({ version: CURRENT_SCHEMA_VERSION });
      const columns = db.prepare('PRAGMA table_info(executor_status)').all() as Array<{ name: string }>;
      expect(columns.some(column => column.name === 'missing_skills_json')).toBe(true);
    } finally { db.close(); }
  });
});
