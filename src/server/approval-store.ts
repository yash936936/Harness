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

const MAX_APPROVAL_INPUT_BYTES = 2 * 1024 * 1024

function toRecord(row: Record<string, unknown>): ApprovalRecord {
  let request: Omit<ApprovalSnapshot, 'input'>
  let input: unknown
  let decision: ApprovalDecisionRecord | undefined
  try {
    request = JSON.parse(String(row['request_json'])) as Omit<ApprovalSnapshot, 'input'>
    const storedInput = row['input_json']
    if (typeof storedInput === 'string') {
      const inputJson = storedInput
      const inputBytes = Buffer.byteLength(inputJson, 'utf8')
      const inputHash = createHash('sha256').update(inputJson, 'utf8').digest('hex')
      if (inputBytes !== Number(row['input_bytes']) || inputHash !== String(row['input_sha256'])) {
        throw new ApprovalStoreError('approval store: immutable content hash mismatch')
      }
      const expectedRequestHash = createHash('sha256').update(JSON.stringify({
        projectId: String(row['project_id']),
        ownerId: String(row['owner_id']),
        requestJson: String(row['request_json']),
        inputHash,
        expiry: Number(row['expires_at']),
      }), 'utf8').digest('hex')
      if (expectedRequestHash !== String(row['request_hash'])) throw new ApprovalStoreError('approval store: approval snapshot binding mismatch')
      input = JSON.parse(inputJson)
    } else {
      // Rows created before migration 15 retain their original full snapshot.
      const legacy = JSON.parse(String(row['request_json'])) as ApprovalSnapshot
      const legacyHash = createHash('sha256').update(JSON.stringify({
        projectId: String(row['project_id']),
        ownerId: String(row['owner_id']),
        requestJson: String(row['request_json']),
        expiry: Number(row['expires_at']),
      }), 'utf8').digest('hex')
      if (legacyHash !== String(row['request_hash'])) throw new ApprovalStoreError('approval store: legacy approval snapshot binding mismatch')
      input = legacy.input
      request = Object.fromEntries(Object.entries(legacy).filter(([key]) => key !== 'input')) as Omit<ApprovalSnapshot, 'input'>
    }
    if (typeof row['decision_json'] === 'string') decision = JSON.parse(row['decision_json']) as ApprovalDecisionRecord
  } catch (error) {
    if (error instanceof ApprovalStoreError) throw error
    throw new ApprovalStoreError('approval store: persisted snapshot is invalid JSON')
  }
  return {
    request: { ...request, input },
    ownerId: String(row['owner_id']),
    status: String(row['status']) as ApprovalStatus,
    expiresAt: new Date(Number(row['expires_at'])).toISOString(),
    ...(decision ? { decision } : {}),
    createdAt: new Date(Number(row['created_at'])).toISOString(),
    updatedAt: new Date(Number(row['updated_at'])).toISOString(),
    version: Number(row['version']),
  }
}

/** Metadata-only projection. The full immutable input is loaded only for a selected live approval. */
function toMetadataRecord(row: Record<string, unknown>): ApprovalRecord {
  if (typeof row['input_json'] === 'string') {
    const full = toRecord(row)
    return { ...full, request: { ...full.request, input: null } }
  }
  if (typeof row['input_sha256'] !== 'string') {
    const legacy = toRecord(row)
    return { ...legacy, request: { ...legacy.request, input: null } }
  }
  let request: Omit<ApprovalSnapshot, 'input'>
  let decision: ApprovalDecisionRecord | undefined
  try {
    const requestJson = String(row['request_json'])
    request = JSON.parse(requestJson) as Omit<ApprovalSnapshot, 'input'>
    const inputHash = String(row['input_sha256'])
    const inputBytes = Number(row['input_bytes'])
    if (!/^[a-f0-9]{64}$/.test(inputHash) || !Number.isSafeInteger(inputBytes) || inputBytes < 0 || inputBytes > MAX_APPROVAL_INPUT_BYTES) {
      throw new ApprovalStoreError('approval store: immutable content metadata is invalid')
    }
    const expectedRequestHash = createHash('sha256').update(JSON.stringify({
      projectId: String(row['project_id']),
      ownerId: String(row['owner_id']),
      requestJson,
      inputHash,
      expiry: Number(row['expires_at']),
    }), 'utf8').digest('hex')
    if (expectedRequestHash !== String(row['request_hash'])) throw new ApprovalStoreError('approval store: approval snapshot binding mismatch')
    if (typeof row['decision_json'] === 'string') decision = JSON.parse(row['decision_json']) as ApprovalDecisionRecord
  } catch (error) {
    if (error instanceof ApprovalStoreError) throw error
    throw new ApprovalStoreError('approval store: persisted metadata is invalid JSON')
  }
  return {
    request: { ...request, input: null },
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
    const { input, ...metadata } = request
    const requestJson = JSON.stringify(metadata)
    const inputJson = JSON.stringify(input)
    if (inputJson === undefined) throw new TypeError('approval store: approval content is not JSON serializable')
    const inputBytes = Buffer.byteLength(inputJson, 'utf8')
    if (Buffer.byteLength(requestJson, 'utf8') > 32 * 1024) throw new TypeError('approval store: approval metadata exceeds 32768 bytes')
    if (inputBytes > MAX_APPROVAL_INPUT_BYTES) throw new TypeError('approval store: approval content exceeds 2097152 bytes')
    const inputHash = createHash('sha256').update(inputJson, 'utf8').digest('hex')
    const hash = createHash('sha256').update(JSON.stringify({ projectId, ownerId, requestJson, inputHash, expiry }), 'utf8').digest('hex')
    await this.ready()
    return this.database.transaction((db) => {
      const prior = rows(db, `SELECT pa.*, pac.input_json, pac.input_sha256, pac.input_bytes
        FROM policy_approvals pa LEFT JOIN policy_approval_content pac ON pac.approval_id = pa.approval_id
        WHERE pa.approval_id = ?`, [request.id])[0]
      if (prior) {
        const legacyRequestJson = JSON.stringify(request)
        const legacyHash = createHash('sha256').update(JSON.stringify({ projectId, ownerId, requestJson: legacyRequestJson, expiry }), 'utf8').digest('hex')
        if (String(prior['request_hash']) !== hash && String(prior['request_hash']) !== legacyHash) {
          throw new ApprovalConflictError('approval store: request id reused with a different snapshot')
        }
        return toRecord(prior)
      }
      const now = this.currentTime()
      db.run(
        'INSERT INTO policy_approvals (approval_id, project_id, owner_id, request_hash, request_json, status, expires_at, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
        [request.id, projectId, ownerId, hash, requestJson, 'pending', expiry, now, now],
      )
      db.run(
        'INSERT INTO policy_approval_content (approval_id, project_id, owner_id, input_json, input_sha256, input_bytes) VALUES (?, ?, ?, ?, ?, ?)',
        [request.id, projectId, ownerId, inputJson, inputHash, inputBytes],
      )
      const inserted = rows(db, `SELECT pa.*, pac.input_json, pac.input_sha256, pac.input_bytes
        FROM policy_approvals pa LEFT JOIN policy_approval_content pac ON pac.approval_id = pa.approval_id
        WHERE pa.approval_id = ?`, [request.id])[0]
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
      const row = rows(db, `SELECT pa.*, pac.input_json, pac.input_sha256, pac.input_bytes
        FROM policy_approvals pa LEFT JOIN policy_approval_content pac ON pac.approval_id = pa.approval_id
        WHERE pa.project_id = ? AND pa.owner_id = ? AND pa.approval_id = ?`, [projectId, ownerId, id])[0]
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
      const found = rows(db, `SELECT pa.*, pac.input_json, pac.input_sha256, pac.input_bytes
        FROM policy_approvals pa LEFT JOIN policy_approval_content pac ON pac.approval_id = pa.approval_id
        WHERE ${filters.map((filter) => filter.replaceAll('project_id', 'pa.project_id').replaceAll('owner_id', 'pa.owner_id').replaceAll('status', 'pa.status').replaceAll('created_at', 'pa.created_at').replaceAll('approval_id', 'pa.approval_id')).join(' AND ')}
        ORDER BY pa.created_at DESC, pa.approval_id DESC LIMIT ?`, values)
      const more = found.length > limit
      const selected = found.slice(0, limit)
      const last = selected[selected.length - 1]
      return {
        items: selected.map(toRecord),
        ...(more && last ? { nextCursor: encodeCursor(Number(last['created_at']), String(last['approval_id'])) } : {}),
      }
    })
  }

  async pageMetadata(projectId: string, ownerId: string, options: { limit?: number; cursor?: string; status?: ApprovalStatus } = {}): Promise<ApprovalPage> {
    required('projectId', projectId, 256)
    required('ownerId', ownerId, 256)
    const limit = options.limit ?? 25
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new RangeError('approval store: page limit must be from 1 to 50')
    if (options.status !== undefined && !['pending', 'approved', 'denied', 'expired'].includes(options.status)) throw new TypeError('approval store: invalid status')
    const cursor = options.cursor === undefined ? undefined : decodeCursor(options.cursor)
    await this.ready()
    return this.database.read((db) => {
      const filters = ['pa.project_id = ?', 'pa.owner_id = ?']
      const values: SQLiteValue[] = [projectId, ownerId]
      if (options.status) { filters.push('pa.status = ?'); values.push(options.status) }
      if (cursor) {
        filters.push('(pa.created_at < ? OR (pa.created_at = ? AND pa.approval_id < ?))')
        values.push(cursor.createdAt, cursor.createdAt, cursor.id)
      }
      values.push(limit + 1)
      const found = rows(db, \`SELECT pa.*, pac.input_sha256, pac.input_bytes
        FROM policy_approvals pa LEFT JOIN policy_approval_content pac ON pac.approval_id = pa.approval_id
        WHERE \${filters.join(' AND ')}
        ORDER BY pa.created_at DESC, pa.approval_id DESC LIMIT ?\`, values)
      const more = found.length > limit
      const selected = found.slice(0, limit)
      const last = selected[selected.length - 1]
      return {
        items: selected.map(toMetadataRecord),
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
      const found = rows(db, `SELECT pa.*, pac.input_sha256, pac.input_bytes FROM policy_approvals pa LEFT JOIN policy_approval_content pac ON pac.approval_id = pa.approval_id WHERE ${filters.map((filter) => filter.replaceAll('project_id', 'pa.project_id').replaceAll('status', 'pa.status').replaceAll('created_at', 'pa.created_at').replaceAll('approval_id', 'pa.approval_id')).join(' AND ')} ORDER BY pa.created_at DESC, pa.approval_id DESC LIMIT ?`, values)
      const more = found.length > limit
      const selected = found.slice(0, limit)
      const last = selected[selected.length - 1]
      return {
        items: selected.map(toMetadataRecord),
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
      const row = rows(db, `SELECT pa.*, pac.input_json, pac.input_sha256, pac.input_bytes
        FROM policy_approvals pa LEFT JOIN policy_approval_content pac ON pac.approval_id = pa.approval_id
        WHERE pa.project_id = ? AND pa.owner_id = ? AND pa.approval_id = ?`, [projectId, ownerId, id])[0]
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
      const updated = rows(db, `SELECT pa.*, pac.input_json, pac.input_sha256, pac.input_bytes
        FROM policy_approvals pa LEFT JOIN policy_approval_content pac ON pac.approval_id = pa.approval_id
        WHERE pa.approval_id = ?`, [id])[0]
      if (!updated || Number(updated['version']) !== expectedVersion + 1) throw new ApprovalConflictError('approval store: concurrent decision won')
      return { record: toRecord(updated) }
    })
    if ('expired' in result) throw new ApprovalConflictError('approval store: approval expired before the decision')
    return result.record
  }

  async expirePending(projectId: string, ownerId: string): Promise<ApprovalRecord[]> {
    required('projectId', projectId, 256)
    required('ownerId', ownerId, 256)
    await this.ready()
    return this.database.transaction((db) => {
      const now = this.currentTime()
      const expired = rows(db, `SELECT pa.*, pac.input_json, pac.input_sha256, pac.input_bytes
        FROM policy_approvals pa LEFT JOIN policy_approval_content pac ON pac.approval_id = pa.approval_id
        WHERE pa.project_id = ? AND pa.status = 'pending' AND pa.expires_at <= ?`, [projectId, now])
      if (!expired.length) return []
      db.run("UPDATE policy_approvals SET status = 'expired', updated_at = ?, version = version + 1 WHERE project_id = ? AND status = 'pending' AND expires_at <= ?", [now, projectId, now])
      return expired.filter((row) => String(row['owner_id']) === ownerId).map((row) => {
        const next = { ...row, status: 'expired', updated_at: now, version: Number(row['version']) + 1 }
        return toRecord(next)
      })
    })
  }
}
