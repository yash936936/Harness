import { Buffer } from 'node:buffer'
import { SQLiteDatabase, type SQLiteConnection, type SQLiteValue, type SQLiteDatabaseOptions } from '../util/sqlite.js'
import { BUDGET_RESERVATION_MIGRATIONS } from '../bundles/app-core/budgets.js'
import { assertValidSessionId } from '../bundles/session-log/store.js'
import type { SessionEvent } from '../bundles/session-log/types.js'

export interface IndexedSession {
  readonly sessionId: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly lastSeq: number
  readonly eventCount: number
  readonly lastEventType: string
  readonly sourceComplete?: boolean
}
export interface IndexedSessionPage {
  readonly items: readonly IndexedSession[]
  readonly nextCursor?: string
}
export interface IndexedSessionEvent {
  readonly seq: number
  readonly ts: string
  readonly type: string
  readonly actor?: string
  readonly summary: Readonly<Record<string, string | number | boolean | null>>
}
export interface IndexedSessionEventPage {
  readonly items: readonly IndexedSessionEvent[]
  readonly nextAfterSeq?: number
  readonly truncatedBeforeSeq?: number
}

const MAX_INDEXED_EVENTS_PER_SESSION = 1_000
const MAX_INDEXED_EVENTS_PER_PROJECT = 20_000
const MAX_INDEXED_SESSIONS_PER_PROJECT = 5_000
const INDEX_PRUNE_INTERVAL = 100

function rows(db: SQLiteConnection, sql: string, values: readonly SQLiteValue[] = []): Record<string, unknown>[] {
  const statement = db.prepare(sql)
  try {
    if (values.length) statement.bind(values)
    const result: Record<string, unknown>[] = []
    while (statement.step()) result.push(statement.getAsObject())
    return result
  } finally { statement.free() }
}
function required(name: string, value: unknown, max = 256): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new TypeError(`session index: invalid ${name}`)
  return value
}
function encodeCursor(updatedAt: string, sessionId: string): string {
  return Buffer.from(JSON.stringify({ updatedAt, sessionId }), 'utf8').toString('base64url')
}
function decodeCursor(cursor: string): { updatedAt: string; sessionId: string } {
  if (typeof cursor !== 'string' || cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw new TypeError('session index: invalid cursor')
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Record<string, unknown>
    if (typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt)) || typeof value.sessionId !== 'string') throw new Error()
    assertValidSessionId(value.sessionId)
    return { updatedAt: value.updatedAt, sessionId: value.sessionId }
  } catch { throw new TypeError('session index: invalid cursor') }
}
function toSession(row: Record<string, unknown>): IndexedSession {
  return {
    sessionId: String(row['session_id']),
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
    lastSeq: Number(row['last_seq']),
    eventCount: Number(row['event_count']),
    lastEventType: String(row['last_event_type']),
  }
}

export class SQLiteSessionIndexStore {
  private readonly database: SQLiteDatabase
  private readyPromise?: Promise<void>
  constructor(path: string, options: SQLiteDatabaseOptions = {}) {
    this.database = new SQLiteDatabase(path, BUDGET_RESERVATION_MIGRATIONS, options)
  }
  private async ready(): Promise<void> {
    if (!this.readyPromise) this.readyPromise = (async () => {
      const plan = await this.database.plan()
      if (plan.pending.length) {
        try { await this.database.apply(plan) }
        catch (error) {
          const current = await this.database.plan()
          if (current.pending.length) await this.database.apply(current)
          else if (current.currentVersion < current.targetVersion) throw error
        }
      }
      await this.database.verify()
    })()
    await this.readyPromise
  }

  async append(projectId: string, event: SessionEvent, summary: Readonly<Record<string, string | number | boolean | null>>, nextByteOffset?: number): Promise<boolean> {
    required('projectId', projectId)
    assertValidSessionId(event.sessionId)
    if (nextByteOffset !== undefined && (!Number.isSafeInteger(nextByteOffset) || nextByteOffset < 0)) throw new TypeError('session index: invalid byte checkpoint')
    required('event type', event.type, 128)
    if (!Number.isSafeInteger(event.seq) || event.seq < 1 || !Number.isFinite(Date.parse(event.ts))) throw new TypeError('session index: invalid event sequence or timestamp')
    if (event.actor !== undefined) required('actor', event.actor)
    const summaryJson = JSON.stringify(summary)
    if (Buffer.byteLength(summaryJson, 'utf8') > 2_048) throw new TypeError('session index: event summary exceeds 2048 bytes')
    await this.ready()
    return this.database.transaction((db) => {
      const prior = rows(db, 'SELECT event_type, actor, summary_json, occurred_at, next_byte_offset FROM ui_session_events WHERE project_id = ? AND session_id = ? AND seq = ?', [projectId, event.sessionId, event.seq])[0]
      if (prior) {
        const same = String(prior['event_type']) === event.type &&
          (prior['actor'] === null ? event.actor === undefined : String(prior['actor']) === event.actor) &&
          String(prior['summary_json']) === summaryJson &&
          String(prior['occurred_at']) === event.ts
        if (!same) throw new Error('session index: conflicting event for an existing session sequence')
        if (nextByteOffset !== undefined && prior['next_byte_offset'] === null) {
          db.run('UPDATE ui_session_events SET next_byte_offset = ? WHERE project_id = ? AND session_id = ? AND seq = ?', [nextByteOffset, projectId, event.sessionId, event.seq])
        } else if (nextByteOffset !== undefined && typeof prior['next_byte_offset'] === 'number' && prior['next_byte_offset'] !== nextByteOffset) {
          throw new Error('session index: conflicting byte checkpoint for an existing session sequence')
        }
        return false
      }
      db.run(
        'INSERT INTO ui_session_events (project_id, session_id, seq, event_type, actor, summary_json, occurred_at, next_byte_offset) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [projectId, event.sessionId, event.seq, event.type, event.actor ?? null, summaryJson, event.ts, nextByteOffset ?? null],
      )
      if (event.seq % INDEX_PRUNE_INTERVAL === 0) {
        db.run(
          'DELETE FROM ui_session_events WHERE project_id = ? AND session_id = ? AND seq <= ?',
          [projectId, event.sessionId, event.seq - MAX_INDEXED_EVENTS_PER_SESSION],
        )
      }
      db.run(
        `INSERT INTO ui_sessions (project_id, session_id, created_at, updated_at, last_seq, event_count, last_event_type)
         VALUES (?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT (project_id, session_id) DO UPDATE SET
           updated_at = excluded.updated_at,
           last_seq = MAX(ui_sessions.last_seq, excluded.last_seq),
           event_count = ui_sessions.event_count + 1,
           last_event_type = CASE WHEN excluded.last_seq >= ui_sessions.last_seq THEN excluded.last_event_type ELSE ui_sessions.last_event_type END`,
        [projectId, event.sessionId, event.ts, event.ts, event.seq, event.type],
      )
      const projectEventCount = Number(rows(db, 'SELECT COUNT(*) AS event_count FROM ui_session_events WHERE project_id = ?', [projectId])[0]?.['event_count'] ?? 0)
      if (projectEventCount > MAX_INDEXED_EVENTS_PER_PROJECT) {
        db.run(
          `DELETE FROM ui_session_events
           WHERE rowid IN (
             SELECT rowid FROM ui_session_events WHERE project_id = ?
             ORDER BY occurred_at ASC, session_id ASC, seq ASC LIMIT ?
           )`,
          [projectId, projectEventCount - MAX_INDEXED_EVENTS_PER_PROJECT],
        )
      }
      db.run(
        `DELETE FROM ui_sessions
         WHERE project_id = ? AND NOT EXISTS (
           SELECT 1 FROM ui_session_events
           WHERE ui_session_events.project_id = ui_sessions.project_id
             AND ui_session_events.session_id = ui_sessions.session_id
         )`,
        [projectId],
      )
      const projectSessionCount = Number(rows(db, 'SELECT COUNT(*) AS session_count FROM ui_sessions WHERE project_id = ?', [projectId])[0]?.['session_count'] ?? 0)
      if (projectSessionCount > MAX_INDEXED_SESSIONS_PER_PROJECT) {
        const excess = projectSessionCount - MAX_INDEXED_SESSIONS_PER_PROJECT
        db.run(
          `DELETE FROM ui_session_events
           WHERE project_id = ? AND session_id IN (
             SELECT session_id FROM ui_sessions WHERE project_id = ?
             ORDER BY updated_at ASC, session_id ASC LIMIT ?
           )`,
          [projectId, projectId, excess],
        )
        db.run(
          `DELETE FROM ui_sessions
           WHERE project_id = ? AND session_id IN (
             SELECT session_id FROM ui_sessions WHERE project_id = ?
             ORDER BY updated_at ASC, session_id ASC LIMIT ?
           )`,
          [projectId, projectId, excess],
        )
      }
      return true
    })
  }

  async getCheckpoint(projectId: string, sessionId: string): Promise<{ lastSeq: number; nextByteOffset?: number } | undefined> {
    required('projectId', projectId)
    assertValidSessionId(sessionId)
    await this.ready()
    return this.database.read((db) => {
      const row = rows(db,
        `SELECT s.last_seq, e.next_byte_offset
         FROM ui_sessions s
         LEFT JOIN ui_session_events e
           ON e.project_id = s.project_id AND e.session_id = s.session_id AND e.seq = s.last_seq
         WHERE s.project_id = ? AND s.session_id = ?`,
        [projectId, sessionId],
      )[0]
      if (!row) return undefined
      return {
        lastSeq: Number(row['last_seq']),
        ...(typeof row['next_byte_offset'] === 'number' ? { nextByteOffset: Number(row['next_byte_offset']) } : {}),
      }
    })
  }

  async page(projectId: string, options: { limit?: number; cursor?: string } = {}): Promise<IndexedSessionPage> {
    required('projectId', projectId)
    const limit = options.limit ?? 25
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new RangeError('session index: page limit must be from 1 to 50')
    const cursor = options.cursor === undefined ? undefined : decodeCursor(options.cursor)
    await this.ready()
    return this.database.read((db) => {
      const found = cursor
        ? rows(db, 'SELECT * FROM ui_sessions WHERE project_id = ? AND (updated_at < ? OR (updated_at = ? AND session_id < ?)) ORDER BY updated_at DESC, session_id DESC LIMIT ?', [projectId, cursor.updatedAt, cursor.updatedAt, cursor.sessionId, limit + 1])
        : rows(db, 'SELECT * FROM ui_sessions WHERE project_id = ? ORDER BY updated_at DESC, session_id DESC LIMIT ?', [projectId, limit + 1])
      const more = found.length > limit
      const selected = found.slice(0, limit)
      const last = selected[selected.length - 1]
      return { items: selected.map(toSession), ...(more && last ? { nextCursor: encodeCursor(String(last['updated_at']), String(last['session_id'])) } : {}) }
    })
  }

  async get(projectId: string, sessionId: string): Promise<IndexedSession | undefined> {
    required('projectId', projectId)
    assertValidSessionId(sessionId)
    await this.ready()
    return this.database.read((db) => {
      const row = rows(db, 'SELECT * FROM ui_sessions WHERE project_id = ? AND session_id = ?', [projectId, sessionId])[0]
      return row ? toSession(row) : undefined
    })
  }

  async pageEvents(projectId: string, sessionId: string, options: { limit?: number; afterSeq?: number } = {}): Promise<IndexedSessionEventPage> {
    required('projectId', projectId)
    assertValidSessionId(sessionId)
    const limit = options.limit ?? 25
    const afterSeq = options.afterSeq ?? 0
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 || !Number.isSafeInteger(afterSeq) || afterSeq < 0) throw new RangeError('session index: event limit must be 1..50 and afterSeq non-negative')
    await this.ready()
    return this.database.read((db) => {
      const first = rows(db, 'SELECT MIN(seq) AS first_seq FROM ui_session_events WHERE project_id = ? AND session_id = ?', [projectId, sessionId])[0]
      const firstSeq = first?.['first_seq'] === null || first?.['first_seq'] === undefined ? 0 : Number(first['first_seq'])
      const found = rows(db, 'SELECT seq, event_type, actor, summary_json, occurred_at FROM ui_session_events WHERE project_id = ? AND session_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?', [projectId, sessionId, afterSeq, limit + 1])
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
        ...(firstSeq > 1 ? { truncatedBeforeSeq: firstSeq - 1 } : {}),
      }
    })
  }
}
