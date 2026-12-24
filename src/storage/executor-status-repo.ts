import type Database from 'better-sqlite3';
import type { ControlExecutorStatusProjection } from '../control/executor-status-projection.js';

export type RevisionedControlExecutorStatusProjection = ControlExecutorStatusProjection & {
  configurationRevision: string;
};

interface StatusRow {
  agent_class_name: string;
  configuration_revision: string;
  class_health: ControlExecutorStatusProjection['classHealth'];
  recent_attempts_json: string;
  recent_recovery_checks_json: string;
  missing_skills_json: string | null;
  updated_at: string;
}

export class ControlExecutorStatusRepo {
  constructor(private readonly db: Database.Database) {}

  findByAgentClassName(
    agentClassName: string,
    configurationRevision: string,
  ): RevisionedControlExecutorStatusProjection | null {
    const row = this.db.prepare(`
      SELECT * FROM executor_status
      WHERE agent_class_name = ? AND configuration_revision = ?
    `).get(agentClassName, configurationRevision) as StatusRow | undefined;
    return row ? rowToProjection(row) : null;
  }

  list(configurationRevision: string): RevisionedControlExecutorStatusProjection[] {
    return (this.db.prepare(`
      SELECT * FROM executor_status
      WHERE configuration_revision = ?
      ORDER BY agent_class_name
    `).all(configurationRevision) as StatusRow[])
      .map(rowToProjection);
  }

  upsert(projection: RevisionedControlExecutorStatusProjection): void {
    this.db.prepare(`
      INSERT INTO executor_status (
        agent_class_name, configuration_revision, class_health,
        recent_attempts_json, recent_recovery_checks_json, missing_skills_json, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(agent_class_name, configuration_revision) DO UPDATE SET
        class_health = excluded.class_health,
        recent_attempts_json = excluded.recent_attempts_json,
        recent_recovery_checks_json = excluded.recent_recovery_checks_json,
        missing_skills_json = excluded.missing_skills_json,
        updated_at = excluded.updated_at
    `).run(
      projection.agentClassName,
      projection.configurationRevision,
      projection.classHealth,
      JSON.stringify(projection.recentAttempts),
      JSON.stringify(projection.recentRecoveryChecks),
      JSON.stringify(projection.missingSkills ?? []),
      projection.updatedAt,
    );
  }
}

function rowToProjection(row: StatusRow): RevisionedControlExecutorStatusProjection {
  const recentAttempts = JSON.parse(
    row.recent_attempts_json,
  ) as ControlExecutorStatusProjection['recentAttempts'];
  const recentRecoveryChecks = JSON.parse(
    row.recent_recovery_checks_json,
  ) as ControlExecutorStatusProjection['recentRecoveryChecks'];
  const missingSkills = JSON.parse(
    row.missing_skills_json ?? '[]',
  ) as ControlExecutorStatusProjection['missingSkills'];
  return {
    agentClassName: row.agent_class_name,
    configurationRevision: row.configuration_revision,
    classHealth: row.class_health,
    recentAttempts,
    recentRecoveryChecks,
    missingSkills: Array.isArray(missingSkills) ? missingSkills : [],
    updatedAt: row.updated_at,
  };
}
