import { BUDGET_RESERVATION_MIGRATIONS } from '../bundles/app-core/budgets.js'
import type { SQLiteMigration } from '../util/sqlite.js'

/** One ordered migration ledger for all per-project UI coordination records. */
export const UI_STATE_MIGRATIONS: readonly SQLiteMigration[] = [
  ...BUDGET_RESERVATION_MIGRATIONS,
  {
    version: 9,
    id: 'durable-ui-tasks',
    sql: `
      CREATE TABLE ui_tasks (
        task_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('queued','running','cancel_requested','completed','failed','cancelled','interrupted')),
        prompt TEXT NOT NULL,
        provider TEXT,
        model TEXT,
        result TEXT,
        error TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        version INTEGER NOT NULL CHECK (version > 0),
        UNIQUE (project_id, idempotency_key)
      );
      CREATE INDEX ui_tasks_project_created ON ui_tasks (project_id, created_at DESC, task_id DESC);
      CREATE INDEX ui_tasks_active ON ui_tasks (project_id, status, updated_at);
    `,
  },
  {
    version: 10,
    id: 'durable-policy-approval-inbox',
    sql: `
      CREATE TABLE policy_approvals (
        approval_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        request_hash TEXT NOT NULL,
        request_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending','approved','denied','expired')),
        expires_at INTEGER NOT NULL,
        decision_json TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        version INTEGER NOT NULL CHECK (version > 0)
      );
      CREATE INDEX policy_approvals_inbox ON policy_approvals (project_id, owner_id, status, created_at DESC, approval_id DESC);
      CREATE INDEX policy_approvals_expiry ON policy_approvals (status, expires_at);
    `,
  },
  {
    version: 11,
    id: 'indexed-ui-task-timeline',
    sql: `
      CREATE TABLE ui_task_events (
        project_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        seq INTEGER NOT NULL CHECK (seq > 0),
        event_type TEXT NOT NULL,
        actor TEXT,
        summary_json TEXT NOT NULL,
        occurred_at TEXT NOT NULL,
        PRIMARY KEY (project_id, session_id, seq)
      );
      CREATE INDEX ui_task_events_task_seq ON ui_task_events (project_id, task_id, seq);
    `,
  }
]
