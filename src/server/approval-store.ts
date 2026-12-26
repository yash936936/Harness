import { createHash } from 'node:crypto'
import type { ActionClass } from '../bundles/tool-registry/index.js'
import { SQLiteDatabase, type SQLiteConnection, type SQLiteValue, type SQLiteDatabaseOptions } from '../util/sqlite.js'
import { BUDGET_RESERVATION_MIGRATIONS } from '../bundles/app-core/budgets.js'

export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired'

export interface ApprovalSnapshot {
  readonly id: string
  readonly sessionId: string
  readonly actor?: string
  readonly tool: string
  readonly class: ActionClass
  readonly reason: string
  readonly input: unknown
  readonly score?: number
  readonly requestedAt: string
}

export interface ApprovalDecisionRecord {
  readonly approve: boolean
  readonly by: string
  readonly note?: string
  readonly decidedAt: string
}

export interface ApprovalRecord {
  readonly request: ApprovalSnapshot
  readonly ownerId: string
  readonly status: ApprovalStatus
  readonly expiresAt: string
  readonly decision?: ApprovalDecisionRecord
  readonly createdAt: string
  readonly updatedAt: string
  readonly version: number
}

export interface ApprovalPage {
  readonly items: readonly ApprovalRecord[]
  readonly nextCursor?: string
}

export class ApprovalStoreError extends Error {
  override name = 'ApprovalStoreError'
}

export class ApprovalConflictError extends ApprovalStoreError {
  override name = 'ApprovalConflictError'
}

export interface SQLiteApprovalStoreOptions extends SQLiteDatabaseOptions {
  readonly now?: () => number
}

const MIGRATIONS = BUDGET_RESERVATION_MIGRATIONS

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
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new TypeError(`approval store: invalid ${name}`)
  return value
}

function encodeCursor(createdAt: number, id: string): string {
  return Buffer.from(JSON.stringify({ createdAt, id }), 'utf8').toString('base64url')
}

function decodeCursor(cursor: string): { createdAt: number; id: string } {
  if (cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw new TypeError('approval store: invalid cursor')
  let value: unknown
  try { value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) } catch { throw new TypeError('approval store: invalid cursor') }
  if (!value || typeof value !== 'object' || !Number.isSafeInteger((value as any).createdAt) ||
      typeof (value as any).id !== 'string' || (value as any).id.length > 256) throw new TypeError('approval store: invalid cursor')
  return value as { createdAt: number; id: string }
}

function toRecord(row: Record<string, unknown>): ApprovalRecord {
  let request: ApprovalSnapshot
  let decision: ApprovalDecisionRecord | undefined
  try {
    request = JSON.parse(String(row['request_json'])) as ApprovalSnapshot
    if (typeof row['decision_json'] === 'string') decision = JSON.parse(row['decision_json']) as ApprovalDecisionRecord
  } catch {
    throw new ApprovalStoreError('approval store: persisted snapshot is invalid JSON')
  }
  return {
    request,
    ownerId: String(row['owner_id']),
    status: String(row['status']) as ApprovalStatus,
    expiresAt: new Date(Number(row['expires_at'])).toISOString(),
    ...(decision ? { decision } : {}),
    createdAt: new Date(Number(row['created_at'])).toISOString(),
    updatedAt: new Date(Number(row['updated_at'])).toISOString(),
    version: Number(row['version']),
  }
}

/**
 * Durable, owner-scoped approval snapshots. Decisions use versioned CAS and
 * expiry checks in the same SQLite transaction. An approval owned by another
 * Harness process is never exposed in this process's inbox.
 */
export class SQLiteApprovalStore {
  private readonly database: SQLiteDatabase
  private readonly now: () => number
  private readyPromise?: Promise<void>

  constructor(path: string, options: SQLiteApprovalStoreOptions = {}) {
    this.database = new SQLiteDatabase(path, MIGRATIONS, options)
    this.now = options.now ?? Date.now
  }

  private currentTime(): number {
    const value = this.now()
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('approval store: clock must return a non-negative safe integer')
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

  async create(projectId: string, ownerId: string, request: ApprovalSnapshot, expiresAt: string): Promise<ApprovalRecord> {
    required('projectId', projectId, 256)
    required('ownerId', ownerId, 256)
    required('approval id', request.id, 256)
    required('sessionId', request.sessionId, 256)
    required('tool', request.tool, 128)
    required('reason', request.reason, 2_000)
    required('requestedAt', request.requestedAt, 64)
    const expiry = Date.parse(expiresAt)
    const created = Date.parse(request.requestedAt)
    if (!Number.isSafeInteger(expiry) || !Number.isSafeInteger(created) || expiry <= this.currentTime() || expiry <= created) {
      throw new TypeError('approval store: expiry must be after request time and in the future')
    }
    const requestJson = JSON.stringify(request)
    if (Buffer.byteLength(requestJson, 'utf8') > 32 * 1024) throw new TypeError('approval store: immutable request snapshot exceeds 32768 bytes')
    const hash = createHash('sha256').update(JSON.stringify({ projectId, ownerId, requestJson, expiry }), 'utf8').digest('hex')
    await this.ready()
    return this.database.transaction((db) => {
      const prior = rows(db, 'SELECT * FROM policy_approvals WHERE approval_id = ?', [request.id])[0]
      if (prior) {
        if (String(prior['request_hash']) !== hash) throw new ApprovalConflictError('approval store: request id reused with a different snapshot')
        return toRecord(prior)
      }
      const now = this.currentTime()
      db.run(
        'INSERT INTO policy_approvals (approval_id, project_id, owner_id, request_hash, request_json, status, expires_at, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
        [request.id, projectId, ownerId, hash, requestJson, 'pending', expiry, now, now],
      )
      const inserted = rows(db, 'SELECT * FROM policy_approvals WHERE approval_id = ?', [request.id])[0]
      if (!inserted) throw new ApprovalStoreError('approval store: inserted snapshot could not be read')
      return toRecord(inserted)
    })
  }

  async get(projectId: string, ownerId: string, id: string): Promise<ApprovalRecord | undefined> {
    required('projectId', projectId, 256)
    required('ownerId', ownerId, 256)
    required('approval id', id, 256)
    await this.ready()
    return this.database.read((db) => {
      const row = rows(db, 'SELECT * FROM policy_approvals WHERE project_id = ? AND owner_id = ? AND approval_id = ?', [projectId, ownerId, id])[0]
      return row ? toRecord(row) : undefined
    })
  }

  async page(projectId: string, ownerId: string, options: { limit?: number; cursor?: string; status?: ApprovalStatus } = {}): Promise<ApprovalPage> {
    required('projectId', projectId, 256)
    required('ownerId', ownerId, 256)
    const limit = options.limit ?? 25
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new RangeError('approval store: page limit must be from 1 to 50')
    if (options.status !== undefined && !['pending', 'approved', 'denied', 'expired'].includes(options.status)) throw new TypeError('approval store: invalid status')
    const cursor = options.cursor === undefined ? undefined : decodeCursor(options.cursor)
    await this.ready()
    return this.database.read((db) => {
      const filters = ['project_id = ?', 'owner_id = ?']
      const values: SQLiteValue[] = [projectId, ownerId]
      if (options.status) { filters.push('status = ?'); values.push(options.status) }
      if (cursor) {
        filters.push('(created_at < ? OR (created_at = ? AND approval_id < ?))')
        values.push(cursor.createdAt, cursor.createdAt, cursor.id)
      }
      values.push(limit + 1)
      const found = rows(db, `SELECT * FROM policy_approvals WHERE ${filters.join(' AND ')} ORDER BY created_at DESC, approval_id DESC LIMIT ?`, values)
      const more = found.length > limit
      const selected = found.slice(0, limit)
      const last = selected[selected.length - 1]
      return {
        items: selected.map(toRecord),
        ...(more && last ? { nextCursor: encodeCursor(Number(last['created_at']), String(last['approval_id'])) } : {}),
      }
    })
  }

  async history(projectId: string, options: { limit?: number; cursor?: string; status?: Exclude<ApprovalStatus, 'pending'> } = {}): Promise<ApprovalPage> {
    required('projectId', projectId, 256)
    const limit = options.limit ?? 25
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new RangeError('approval store: page limit must be from 1 to 50')
    if (options.status !== undefined && !['approved', 'denied', 'expired'].includes(options.status)) throw new TypeError('approval store: history status must be terminal')
    const cursor = options.cursor === undefined ? undefined : decodeCursor(options.cursor)
    await this.ready()
    return this.database.read((db) => {
      const filters = ['project_id = ?', "status IN ('approved','denied','expired')"]
      const values: SQLiteValue[] = [projectId]
      if (options.status) { filters.push('status = ?'); values.push(options.status) }
      if (cursor) {
        filters.push('(created_at < ? OR (created_at = ? AND approval_id < ?))')
        values.push(cursor.createdAt, cursor.createdAt, cursor.id)
      }
      values.push(limit + 1)
      const found = rows(db, `SELECT * FROM policy_approvals WHERE ${filters.join(' AND ')} ORDER BY created_at DESC, approval_id DESC LIMIT ?`, values)
      const more = found.length > limit
      const selected = found.slice(0, limit)
      const last = selected[selected.length - 1]
      return {
        items: selected.map(toRecord),
        ...(more && last ? { nextCursor: encodeCursor(Number(last['created_at']), String(last['approval_id'])) } : {}),
      }
    })
  }

  async resolve(projectId: string, ownerId: string, id: string, expectedVersion: number, decision: { approve: boolean; by: string; note?: string }): Promise<ApprovalRecord> {
    required('projectId', projectId, 256)
    required('ownerId', ownerId, 256)
    required('approval id', id, 256)
    required('actor', decision.by, 256)
    if (typeof decision.approve !== 'boolean' || (decision.note !== undefined && (typeof decision.note !== 'string' || decision.note.length > 2_000))) {
      throw new TypeError('approval store: invalid decision')
    }
    if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) throw new TypeError('approval store: invalid expectedVersion')
    await this.ready()
    const result = await this.database.transaction((db) => {
      const row = rows(db, 'SELECT * FROM policy_approvals WHERE project_id = ? AND owner_id = ? AND approval_id = ?', [projectId, ownerId, id])[0]
      if (!row) throw new ApprovalStoreError('approval store: approval not found')
      const current = toRecord(row)
      if (current.version !== expectedVersion) throw new ApprovalConflictError('approval store: stale approval version')
      if (current.status !== 'pending') throw new ApprovalConflictError('approval store: approval is no longer pending')
      const now = this.currentTime()
      if (Number(row['expires_at']) <= now) {
        db.run("UPDATE policy_approvals SET status = 'expired', updated_at = ?, version = version + 1 WHERE approval_id = ? AND version = ? AND status = 'pending'", [now, id, expectedVersion])
        return { expired: true as const }
      }
      const decisionRecord: ApprovalDecisionRecord = {
        approve: decision.approve,
        by: decision.by,
        ...(decision.note ? { note: decision.note } : {}),
        decidedAt: new Date(now).toISOString(),
      }
      db.run(
        'UPDATE policy_approvals SET status = ?, decision_json = ?, updated_at = ?, version = version + 1 WHERE approval_id = ? AND version = ? AND status = ?',
        [decision.approve ? 'approved' : 'denied', JSON.stringify(decisionRecord), now, id, expectedVersion, 'pending'],
      )
      const updated = rows(db, 'SELECT * FROM policy_approvals WHERE approval_id = ?', [id])[0]
      if (!updated || Number(updated['version']) !== expectedVersion + 1) throw new ApprovalConflictError('approval store: concurrent decision won')
      return { record: toRecord(updated) }
    })
    if ('expired' in result) throw new ApprovalConflictError('approval store: approval expired before the decision')
    return result.record
  }

  async denyOrphaned(projectId: string, activeOwnerId: string): Promise<number> {
    required('projectId', projectId, 256)
    required('activeOwnerId', activeOwnerId, 256)
    const now = this.currentTime()
    await this.ready()
    return this.database.transaction((db) => {
      const orphaned = rows(db, "SELECT approval_id FROM policy_approvals WHERE project_id = ? AND owner_id <> ? AND status = 'pending'", [projectId, activeOwnerId])
      if (!orphaned.length) return 0
      const decision = JSON.stringify({
        approve: false,
        by: 'system:restart',
        note: 'pending approval invalidated because its owning process restarted',
        decidedAt: new Date(now).toISOString(),
      })
      db.run(
        "UPDATE policy_approvals SET status = 'denied', decision_json = ?, updated_at = ?, version = version + 1 WHERE project_id = ? AND owner_id <> ? AND status = 'pending'",
        [decision, now, projectId, activeOwnerId],
      )
      return orphaned.length
    })
  }

  async expirePending(projectId: string, ownerId: string): Promise<ApprovalRecord[]> {
    required('projectId', projectId, 256)
    required('ownerId', ownerId, 256)
    await this.ready()
    return this.database.transaction((db) => {
      const now = this.currentTime()
      const expired = rows(db, "SELECT * FROM policy_approvals WHERE project_id = ? AND status = 'pending' AND expires_at <= ?", [projectId, now])
      if (!expired.length) return []
      db.run("UPDATE policy_approvals SET status = 'expired', updated_at = ?, version = version + 1 WHERE project_id = ? AND status = 'pending' AND expires_at <= ?", [now, projectId, now])
      return expired.filter((row) => String(row['owner_id']) === ownerId).map((row) => {
        const next = { ...row, status: 'expired', updated_at: now, version: Number(row['version']) + 1 }
        return toRecord(next)
      })
    })
  }
}
