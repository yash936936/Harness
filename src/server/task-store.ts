import { createHash, randomUUID } from 'node:crypto'
import { SQLiteDatabase, type SQLiteConnection, type SQLiteValue, type SQLiteDatabaseOptions } from '../util/sqlite.js'
import { BUDGET_RESERVATION_MIGRATIONS } from '../bundles/app-core/budgets.js'

export type TaskStatus = 'queued' | 'running' | 'waiting_approval' | 'cancel_requested' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

export interface TaskRecord {
  readonly id: string
  readonly projectId: string
  readonly sessionId: string
  readonly status: TaskStatus
  readonly prompt: string
  readonly provider?: string
  readonly model?: string
  readonly result?: string
  readonly error?: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly version: number
}

export interface CreateTaskInput {
  readonly projectId: string
  readonly sessionId: string
  readonly idempotencyKey: string
  /** Caller must apply the active profile's redactor before persisting user-controlled text. */
  readonly prompt: string
  readonly provider?: string
  readonly model?: string
}

export interface TaskPage {
  readonly items: readonly TaskRecord[]
  readonly nextCursor?: string
}

export interface TaskTimelineEvent {
  readonly seq: number
  readonly ts: string
  readonly type: string
  readonly actor?: string
  readonly summary: Readonly<Record<string, string | number | boolean | null>>
}

export interface TaskTimelinePage {
  readonly items: readonly TaskTimelineEvent[]
  readonly nextAfterSeq?: number
}

export interface TaskDiffPage {
  readonly taskId: string
  readonly seq: number
  readonly offsetBytes: number
  readonly totalBytes: number
  readonly sha256: string
  readonly content: string
  readonly nextOffsetBytes?: number
}

export interface TaskStoreOptions extends SQLiteDatabaseOptions {
  readonly now?: () => number
}

export class TaskStoreError extends Error {
  override name = 'TaskStoreError'
}

export class TaskConflictError extends TaskStoreError {
  override name = 'TaskConflictError'
}

const TASK_MIGRATIONS = BUDGET_RESERVATION_MIGRATIONS

const TRANSITIONS: Readonly<Record<TaskStatus, readonly TaskStatus[]>> = {
  queued: ['running', 'cancelled', 'interrupted'],
  running: ['waiting_approval', 'cancel_requested', 'completed', 'failed', 'cancelled', 'interrupted'],
  waiting_approval: ['running', 'cancel_requested', 'failed', 'cancelled', 'interrupted'],
  cancel_requested: ['cancelled', 'failed', 'interrupted'],
  completed: [],
  failed: [],
  cancelled: [],
  interrupted: [],
}

function rows(db: SQLiteConnection, sql: string, values: readonly SQLiteValue[] = []): Record<string, unknown>[] {
  const statement = db.prepare(sql)
  try {
    if (values.length) statement.bind(values)
    const result: Record<string, unknown>[] = []
    while (statement.step()) result.push(statement.getAsObject())
    return result
  } finally {
    statement.free()
  }
}

function required(name: string, value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new TypeError(`task store: invalid ${name}`)
  return value
}

function timestamp(value: number): string {
  return new Date(value).toISOString()
}

function toTask(row: Record<string, unknown>): TaskRecord {
  return {
    id: String(row['task_id']),
    projectId: String(row['project_id']),
    sessionId: String(row['session_id']),
    status: String(row['status']) as TaskStatus,
    prompt: String(row['prompt']),
    ...(typeof row['provider'] === 'string' ? { provider: row['provider'] } : {}),
    ...(typeof row['model'] === 'string' ? { model: row['model'] } : {}),
    ...(typeof row['result'] === 'string' ? { result: row['result'] } : {}),
    ...(typeof row['error'] === 'string' ? { error: row['error'] } : {}),
    createdAt: timestamp(Number(row['created_at'])),
    updatedAt: timestamp(Number(row['updated_at'])),
    version: Number(row['version']),
  }
}

function encodeCursor(createdAt: number, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt, id }), 'utf8').toString('base64url')
}

function decodeCursor(cursor: string): { createdAt: number; id: string } {
  if (cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw new TypeError('task store: invalid cursor')
  let value: unknown
  try { value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) } catch { throw new TypeError('task store: invalid cursor') }
  if (!value || typeof value !== 'object' || !Number.isSafeInteger((value as any).createdAt) ||
      typeof (value as any).id !== 'string' || !/^[0-9a-f-]{36}$/i.test((value as any).id)) {
    throw new TypeError('task store: invalid cursor')
  }
  return value as { createdAt: number; id: string }
}

/**
 * Project-local durable task metadata. Every state transition is a versioned
 * compare-and-set inside one SQLite transaction. The store never executes work
 * and never automatically replays an interrupted task.
 */
export class SQLiteTaskStore {
  private readonly database: SQLiteDatabase
  private readonly now: () => number
  private readonly sessionTasks = new Map<string, string>()
  private readonly maxSessionMappings = 256

  private sessionKey(projectId: string, sessionId: string): string {
    return JSON.stringify([projectId, sessionId])
  }
  private readyPromise?: Promise<void>

  constructor(path: string, options: TaskStoreOptions = {}) {
    this.database = new SQLiteDatabase(path, TASK_MIGRATIONS, options)
    this.now = options.now ?? Date.now
  }

  private rememberSession(projectId: string, sessionId: string, taskId: string): void {
    const key = this.sessionKey(projectId, sessionId)
    this.sessionTasks.delete(key)
    this.sessionTasks.set(key, taskId)
    if (this.sessionTasks.size > this.maxSessionMappings) {
      const oldest = this.sessionTasks.keys().next().value
      if (oldest) this.sessionTasks.delete(oldest)
    }
  }

  private currentTime(): number {
    const value = this.now()
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('task store: clock must return a non-negative safe integer')
    return value
  }

  private async ready(): Promise<void> {
    if (!this.readyPromise) this.readyPromise = (async () => {
      const plan = await this.database.plan()
      if (plan.pending.length) {
        try {
          await this.database.apply(plan)
        } catch (error) {
          const current = await this.database.plan()
          if (current.pending.length) await this.database.apply(current)
          else if (current.currentVersion < current.targetVersion) throw error
        }
      }
      await this.database.verify()
    })()
    await this.readyPromise
  }

  async create(input: CreateTaskInput): Promise<{ task: TaskRecord; created: boolean }> {
    const projectId = required('projectId', input.projectId, 256)
    const sessionId = required('sessionId', input.sessionId, 256)
    const idempotencyKey = required('idempotencyKey', input.idempotencyKey, 256)
    const prompt = required('prompt', input.prompt, 16_000)
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(idempotencyKey)) throw new TypeError('task store: invalid idempotencyKey')
    const provider = input.provider === undefined ? undefined : required('provider', input.provider, 128)
    const model = input.model === undefined ? undefined : required('model', input.model, 256)
    const requestHash = createHash('sha256').update(JSON.stringify({ prompt, provider, model }), 'utf8').digest('hex')
    await this.ready()
    let result: { task: TaskRecord; created: boolean }
    try {
      result = await this.database.transaction((db) => {
      const prior = rows(db, 'SELECT * FROM ui_tasks WHERE project_id = ? AND idempotency_key = ?', [projectId, idempotencyKey])[0]
      if (prior) {
        if (String(prior['request_hash']) !== requestHash) throw new TaskConflictError('task store: idempotency key reused with different input')
        return { task: toTask(prior), created: false }
      }
      const now = this.currentTime()
      const id = randomUUID()
      db.run(
        'INSERT INTO ui_tasks (task_id, project_id, session_id, idempotency_key, request_hash, status, prompt, provider, model, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
        [id, projectId, sessionId, idempotencyKey, requestHash, 'queued', prompt, provider ?? null, model ?? null, now, now],
      )
      const row = rows(db, 'SELECT * FROM ui_tasks WHERE task_id = ?', [id])[0]
      if (!row) throw new TaskStoreError('task store: inserted task could not be read')
      return { task: toTask(row), created: true }
      })
    } catch (error) {
      if (error instanceof Error && /UNIQUE constraint failed: ui_tasks\.project_id, ui_tasks\.session_id/.test(error.message)) {
        throw new TaskConflictError('task store: session is already assigned to a task')
      }
      throw error
    }
    if (['queued', 'running', 'cancel_requested'].includes(result.task.status)) this.rememberSession(projectId, result.task.sessionId, result.task.id)
    return result
  }

  async get(projectId: string, id: string): Promise<TaskRecord | undefined> {
    required('projectId', projectId, 256)
    required('taskId', id, 64)
    await this.ready()
    const task = await this.database.read((db) => {
      const row = rows(db, 'SELECT * FROM ui_tasks WHERE project_id = ? AND task_id = ?', [projectId, id])[0]
      return row ? toTask(row) : undefined
    })
    if (task && ['queued', 'running', 'waiting_approval', 'cancel_requested'].includes(task.status)) this.rememberSession(projectId, task.sessionId, task.id)
    return task
  }

  async page(projectId: string, options: { limit?: number; cursor?: string } = {}): Promise<TaskPage> {
    required('projectId', projectId, 256)
    const limit = options.limit ?? 25
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new RangeError('task store: page limit must be from 1 to 50')
    const cursor = options.cursor === undefined ? undefined : decodeCursor(options.cursor)
    await this.ready()
    const page = await this.database.read((db) => {
      const found = cursor
        ? rows(db, 'SELECT * FROM ui_tasks WHERE project_id = ? AND (created_at < ? OR (created_at = ? AND task_id < ?)) ORDER BY created_at DESC, task_id DESC LIMIT ?', [projectId, cursor.createdAt, cursor.createdAt, cursor.id, limit + 1])
        : rows(db, 'SELECT * FROM ui_tasks WHERE project_id = ? ORDER BY created_at DESC, task_id DESC LIMIT ?', [projectId, limit + 1])
      const more = found.length > limit
      const selected = found.slice(0, limit)
      const items = selected.map(toTask)
      const last = selected[selected.length - 1]
      return {
        items,
        ...(more && last ? { nextCursor: encodeCursor(Number(last['created_at']), String(last['task_id'])) } : {}),
      }
    })
    for (const task of page.items) {
      if (['queued', 'running', 'waiting_approval', 'cancel_requested'].includes(task.status)) this.rememberSession(projectId, task.sessionId, task.id)
    }
    return page
  }

  async appendTimelineEvent(projectId: string, event: { sessionId: string; seq: number; ts: string; type: string; actor?: string }, summary: Readonly<Record<string, string | number | boolean | null>>, diffContent?: string): Promise<boolean> {
    required('projectId', projectId, 256)
    required('sessionId', event.sessionId, 256)
    required('event type', event.type, 128)
    if (!Number.isSafeInteger(event.seq) || event.seq < 1 || !Number.isFinite(Date.parse(event.ts))) throw new TypeError('task store: invalid timeline event sequence or timestamp')
    if (event.actor !== undefined) required('event actor', event.actor, 256)
    const key = this.sessionKey(projectId, event.sessionId)
    const explicitTaskId = typeof summary['taskId'] === 'string' ? summary['taskId'] : undefined
    const taskId = explicitTaskId ?? this.sessionTasks.get(key)
    if (!taskId) return false
    const summaryJson = JSON.stringify(summary)
    if (Buffer.byteLength(summaryJson, 'utf8') > 4_096) throw new TypeError('task store: timeline summary exceeds 4096 bytes')
    await this.ready()
    return this.database.transaction((db) => {
      const task = rows(db, 'SELECT task_id, status FROM ui_tasks WHERE project_id = ? AND task_id = ? AND session_id = ?', [projectId, taskId, event.sessionId])[0]
      if (!task) return false
      const prior = rows(db, 'SELECT seq FROM ui_task_events WHERE project_id = ? AND session_id = ? AND seq = ?', [projectId, event.sessionId, event.seq])[0]
      if (prior) return false
      db.run(
        'INSERT INTO ui_task_events (project_id, task_id, session_id, seq, event_type, actor, summary_json, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [projectId, taskId, event.sessionId, event.seq, event.type, event.actor ?? null, summaryJson, event.ts],
      )
      if (event.type === 'file.change' && diffContent !== undefined) {
        const diffBytes = Buffer.from(diffContent, 'utf8')
        if (diffBytes.byteLength > 2_097_152) throw new RangeError('task store: write diff exceeds 2 MiB')
        const requiredSummaryString = (key: string): string => {
          const value = summary[key]
          if (typeof value !== 'string' || !value) throw new TypeError(`task store: file change is missing ${key}`)
          return value
        }
        const requiredSummaryNumber = (key: string): number => {
          const value = summary[key]
          if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new TypeError(`task store: file change has invalid ${key}`)
          return value
        }
        const operation = requiredSummaryString('operation')
        if (operation !== 'create' && operation !== 'edit') throw new TypeError('task store: file change operation is invalid')
        if (requiredSummaryNumber('diffBytes') !== diffBytes.byteLength) throw new TypeError('task store: file change diff byte count does not match its content')
        const diffSha256 = createHash('sha256').update(diffBytes).digest('hex')
        db.run(
          'INSERT INTO ui_task_diffs (project_id, task_id, seq, path, operation, before_sha256, after_sha256, before_bytes, after_bytes, diff_text, diff_bytes, diff_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [projectId, taskId, event.seq, requiredSummaryString('path'), operation, requiredSummaryString('beforeSha256'), requiredSummaryString('afterSha256'), requiredSummaryNumber('beforeBytes'), requiredSummaryNumber('afterBytes'), diffContent, diffBytes.byteLength, diffSha256, Date.parse(event.ts)],
        )
      }
      if (event.type === 'approval.pending' && task['status'] === 'running') {
        db.run("UPDATE ui_tasks SET status = 'waiting_approval', updated_at = ?, version = version + 1 WHERE project_id = ? AND task_id = ? AND status = 'running'", [Date.parse(event.ts), projectId, taskId])
      } else if (event.type === 'approval.resolved' && summary['outcome'] === 'approved' && task['status'] === 'waiting_approval') {
        db.run("UPDATE ui_tasks SET status = 'running', updated_at = ?, version = version + 1 WHERE project_id = ? AND task_id = ? AND status = 'waiting_approval'", [Date.parse(event.ts), projectId, taskId])
      }
      db.run(
        'DELETE FROM ui_task_events WHERE project_id = ? AND task_id = ? AND seq NOT IN (SELECT seq FROM ui_task_events WHERE project_id = ? AND task_id = ? ORDER BY seq DESC LIMIT 500)',
        [projectId, taskId, projectId, taskId],
      )
      if (['task.completed', 'task.failed', 'task.cancelled', 'task.interrupted'].includes(event.type) && this.sessionTasks.get(key) === taskId) this.sessionTasks.delete(key)
      return true
    })
  }

  /** Recent completed task history for a session, ordered oldest first and bounded by task-start sequence. */
  async recentForSession(projectId: string, sessionId: string, excludeTaskId: string, limit = 5, beforeSeq?: number): Promise<TaskRecord[]> {
    required('projectId', projectId, 256)
    required('sessionId', sessionId, 256)
    required('taskId', excludeTaskId, 64)
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10) throw new RangeError('task store: history limit must be from 1 to 10')
    if (beforeSeq !== undefined && (!Number.isSafeInteger(beforeSeq) || beforeSeq < 1)) throw new RangeError('task store: history sequence must be a positive integer')
    await this.ready()
    return this.database.read((db) => {
      const found = rows(db, `
        SELECT t.*
        FROM ui_tasks t
        JOIN (
          SELECT task_id,
            COALESCE(
              MAX(CASE WHEN event_type = 'task.started' THEN seq END),
              MAX(CASE WHEN event_type IN ('task.completed', 'task.failed', 'task.cancelled') THEN seq END)
            ) AS started_seq,
            MAX(CASE WHEN event_type IN ('task.completed', 'task.failed', 'task.cancelled') THEN seq END) AS terminal_seq
          FROM ui_task_events
          WHERE project_id = ? AND session_id = ? AND (? IS NULL OR seq <= ?)
          GROUP BY task_id
          HAVING started_seq IS NOT NULL AND (? IS NULL OR terminal_seq IS NOT NULL)
        ) started ON started.task_id = t.task_id
        WHERE t.project_id = ? AND t.session_id = ? AND t.task_id <> ?
          AND t.status IN ('completed', 'failed', 'cancelled', 'interrupted')
        ORDER BY started.started_seq DESC, t.created_at DESC, t.task_id DESC
        LIMIT ?
      `, [projectId, sessionId, beforeSeq ?? null, beforeSeq ?? null, beforeSeq ?? null, projectId, sessionId, excludeTaskId, limit])
      return found.map(toTask).reverse()
    })
  }

  /** Legacy terminal tasks whose event index predates the current session-history projection. */
  async legacyRecentForSession(projectId: string, sessionId: string, excludeTaskId: string, limit = 10): Promise<TaskRecord[]> {
    required('projectId', projectId, 256)
    required('sessionId', sessionId, 256)
    required('taskId', excludeTaskId, 64)
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10) throw new RangeError('task store: legacy history limit must be from 1 to 10')
    await this.ready()
    return this.database.read((db) => {
      const found = rows(db, 'SELECT t.* FROM ui_tasks t WHERE t.project_id = ? AND t.session_id = ? AND t.task_id <> ? AND t.status IN (\'completed\', \'failed\', \'cancelled\', \'interrupted\') AND NOT EXISTS (SELECT 1 FROM ui_task_events e WHERE e.project_id = t.project_id AND e.task_id = t.task_id) ORDER BY t.created_at DESC, t.task_id DESC LIMIT ?', [projectId, sessionId, excludeTaskId, limit])
      return found.map(toTask).reverse()
    })
  }

  async pageTimeline(projectId: string, taskId: string, options: { limit?: number; afterSeq?: number } = {}): Promise<TaskTimelinePage> {
    required('projectId', projectId, 256)
    required('taskId', taskId, 64)
    const limit = options.limit ?? 25
    const afterSeq = options.afterSeq ?? 0
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 || !Number.isSafeInteger(afterSeq) || afterSeq < 0) {
      throw new RangeError('task store: timeline limit must be 1..50 and afterSeq a non-negative integer')
    }
    await this.ready()
    return this.database.read((db) => {
      const found = rows(db, 'SELECT seq, event_type, actor, summary_json, occurred_at FROM ui_task_events WHERE project_id = ? AND task_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?', [projectId, taskId, afterSeq, limit + 1])
      const more = found.length > limit
      const selected = found.slice(0, limit)
      return {
        items: selected.map((row) => ({
          seq: Number(row['seq']),
          ts: String(row['occurred_at']),
          type: String(row['event_type']),
          ...(typeof row['actor'] === 'string' ? { actor: row['actor'] } : {}),
          summary: JSON.parse(String(row['summary_json'])) as Record<string, string | number | boolean | null>,
        })),
        ...(more && selected.length ? { nextAfterSeq: Number(selected[selected.length - 1]!['seq']) } : {}),
      }
    })
  }

  async readDiffPage(projectId: string, taskId: string, seq: number, offsetBytes = 0, limitBytes = 64 * 1024): Promise<TaskDiffPage | undefined> {
    required('projectId', projectId, 256)
    required('taskId', taskId, 64)
    if (!Number.isSafeInteger(seq) || seq < 1 || !Number.isSafeInteger(offsetBytes) || offsetBytes < 0 || offsetBytes > 2_097_152 ||
        !Number.isSafeInteger(limitBytes) || limitBytes < 1 || limitBytes > 64 * 1024) {
      throw new RangeError('task store: diff page sequence, offset or size is invalid')
    }
    await this.ready()
    return this.database.read((db) => {
      const row = rows(db, 'SELECT diff_text, diff_bytes, diff_sha256 FROM ui_task_diffs WHERE project_id = ? AND task_id = ? AND seq = ?', [projectId, taskId, seq])[0]
      if (!row) return undefined
      const bytes = Buffer.from(String(row['diff_text']), 'utf8')
      const expectedBytes = Number(row['diff_bytes'])
      const expectedHash = String(row['diff_sha256'])
      const actualHash = createHash('sha256').update(bytes).digest('hex')
      if (bytes.byteLength !== expectedBytes || actualHash !== expectedHash) throw new TaskStoreError('task store: persisted diff integrity check failed')
      if (offsetBytes > bytes.byteLength || (offsetBytes < bytes.byteLength && offsetBytes > 0 && (bytes[offsetBytes]! & 0xc0) === 0x80)) {
        throw new RangeError('task store: diff offset is not a UTF-8 boundary')
      }
      let end = Math.min(bytes.byteLength, offsetBytes + limitBytes)
      while (end > offsetBytes && end < bytes.byteLength && (bytes[end]! & 0xc0) === 0x80) end--
      return {
        taskId, seq, offsetBytes, totalBytes: bytes.byteLength, sha256: expectedHash,
        content: bytes.subarray(offsetBytes, end).toString('utf8'),
        ...(end < bytes.byteLength ? { nextOffsetBytes: end } : {}),
      }
    })
  }

  async transition(input: { projectId: string; taskId: string; expectedVersion: number; to: TaskStatus; result?: string; error?: string }): Promise<TaskRecord> {
    required('projectId', input.projectId, 256)
    required('taskId', input.taskId, 64)
    if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) throw new TypeError('task store: invalid expectedVersion')
    if (input.result !== undefined && input.result.length > 16_000) throw new TypeError('task store: result exceeds 16000 characters')
    if (input.error !== undefined && input.error.length > 2_000) throw new TypeError('task store: error exceeds 2000 characters')
    await this.ready()
    return this.database.transaction((db) => {
      const row = rows(db, 'SELECT * FROM ui_tasks WHERE project_id = ? AND task_id = ?', [input.projectId, input.taskId])[0]
      if (!row) throw new TaskStoreError('task store: task not found')
      const current = toTask(row)
      if (current.version !== input.expectedVersion) throw new TaskConflictError('task store: stale task version')
      if (!TRANSITIONS[current.status].includes(input.to)) throw new TaskConflictError(`task store: invalid transition ${current.status} -> ${input.to}`)
      const now = this.currentTime()
      db.run(
        'UPDATE ui_tasks SET status = ?, result = ?, error = ?, updated_at = ?, version = version + 1 WHERE project_id = ? AND task_id = ? AND version = ? AND status = ?',
        [input.to, input.result ?? null, input.error ?? null, now, input.projectId, input.taskId, input.expectedVersion, current.status],
      )
      const updated = rows(db, 'SELECT * FROM ui_tasks WHERE project_id = ? AND task_id = ?', [input.projectId, input.taskId])[0]
      if (!updated || Number(updated['version']) !== input.expectedVersion + 1) throw new TaskConflictError('task store: concurrent transition won')
      return toTask(updated)
    })
  }

  async requestCancel(projectId: string, taskId: string, expectedVersion: number): Promise<TaskRecord> {
    const task = await this.get(projectId, taskId)
    if (!task) throw new TaskStoreError('task store: task not found')
    if (task.version !== expectedVersion) throw new TaskConflictError('task store: stale task version')
    if (task.status === 'queued') return this.transition({ projectId, taskId, expectedVersion, to: 'cancelled' })
    if (task.status === 'running' || task.status === 'waiting_approval') return this.transition({ projectId, taskId, expectedVersion, to: 'cancel_requested' })
    if (task.status === 'cancel_requested') return task
    throw new TaskConflictError('task store: terminal task cannot be cancelled')
  }

  /** Stop after restart without replaying a task that may have made external side effects. */
  async recoverInterrupted(projectId: string): Promise<number> {
    required('projectId', projectId, 256)
    await this.ready()
    return this.database.transaction((db) => {
      const active = rows(db, 'SELECT task_id FROM ui_tasks WHERE project_id = ? AND status IN (\'queued\',\'running\',\'waiting_approval\',\'cancel_requested\')', [projectId])
      if (!active.length) return 0
      const now = this.currentTime()
      db.run(
        'UPDATE ui_tasks SET status = \'interrupted\', error = \'process restarted; automatic replay is disabled\', updated_at = ?, version = version + 1 WHERE project_id = ? AND status IN (\'queued\',\'running\',\'waiting_approval\',\'cancel_requested\')',
        [now, projectId],
      )
      return active.length
    })
  }
}
