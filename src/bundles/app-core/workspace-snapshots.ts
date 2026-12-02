import { createHash } from 'node:crypto'
import type {
  WorkspaceSnapshotManifest,
  WorkspaceSnapshotStore,
  WorkspaceCheckpoint,
  WorkspaceCheckpointStore,
  WorkspaceTransferLimits,
} from '../../architecture/contracts.js'
import { workspaceManifestSha256, validateWorkspaceSnapshotManifest } from './workspace-transfer.js'
import { BUDGET_RESERVATION_MIGRATIONS } from './budgets.js'
import { SQLiteDatabase, type SQLiteConnection, type SQLiteValue, type SQLiteDatabaseOptions } from '../../util/sqlite.js'

export interface SQLiteWorkspaceSnapshotStoreOptions extends SQLiteDatabaseOptions {
  readonly now?: () => number
}

const MAX_CHECKPOINT_RETENTION_MS = 7 * 24 * 60 * 60 * 1_000

function query(db: SQLiteConnection, sql: string, values: readonly SQLiteValue[] = []): Record<string, unknown>[] {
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

function required(name: string, value: unknown, max = 256): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || value !== value.trim()) {
    throw new TypeError(`workspace snapshot store: invalid ${name}`)
  }
  return value
}

function positiveFence(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError('workspace snapshot store: fencingToken must be a positive integer')
}

function canonicalTime(value: string): number {
  const parsed = Date.parse(value)
  if (!Number.isSafeInteger(parsed) || parsed < 0 || new Date(parsed).toISOString() !== value) {
    throw new TypeError('workspace snapshot store: invalid manifest timestamp')
  }
  return parsed
}

/** Durable mapping from a provider snapshot ID to the exact validated manifest and creating fence. */
export class SQLiteWorkspaceSnapshotStore implements WorkspaceSnapshotStore, WorkspaceCheckpointStore {
  private readonly database: SQLiteDatabase
  private readonly now: () => number
  private readyPromise?: Promise<void>

  constructor(path: string, options: SQLiteWorkspaceSnapshotStoreOptions = {}) {
    this.database = new SQLiteDatabase(path, BUDGET_RESERVATION_MIGRATIONS, options)
    this.now = options.now ?? Date.now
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

  async save(input: {
    readonly workspaceId: string
    readonly ownerId: string
    readonly leaseId: string
    readonly fencingToken: number
    readonly manifest: WorkspaceSnapshotManifest
    readonly limits: WorkspaceTransferLimits
  }): Promise<void> {
    const workspaceId = required('workspaceId', input.workspaceId)
    const ownerId = required('ownerId', input.ownerId)
    const leaseId = required('leaseId', input.leaseId)
    positiveFence(input.fencingToken)
    if (!input.manifest || typeof input.manifest !== 'object') throw new TypeError('workspace snapshot store: manifest is required')
    validateWorkspaceSnapshotManifest(input.manifest, input.limits)
    const manifest = input.manifest
    const createdAt = canonicalTime(manifest.createdAt)
    const now = this.now()
    if (!Number.isSafeInteger(now) || now < 0) throw new RangeError('workspace snapshot store: clock must return a non-negative safe integer')
    if (createdAt > now) throw new RangeError('workspace snapshot store: manifest timestamp is in the future')
    const json = JSON.stringify(manifest)
    const manifestHash = createHash('sha256').update(json, 'utf8').digest('hex')
    await this.ready()
    await this.database.transaction((db) => {
      const session = query(db, `SELECT s.project_id, s.task_id, s.owner_id, s.lease_id, s.fencing_token, s.expires_at, s.state\n        FROM workspace_sessions s JOIN resource_leases l ON l.lease_id = s.lease_id\n        WHERE s.workspace_id = ? AND l.owner_id = s.owner_id AND l.fencing_token = s.fencing_token\n          AND l.state = 'active' AND l.expires_at > ?`, [workspaceId, now])[0]
      if (!session || String(session['project_id']) !== manifest.projectId || String(session['task_id']) !== manifest.taskId ||
          String(session['owner_id']) !== ownerId || String(session['lease_id']) !== leaseId ||
          Number(session['fencing_token']) !== input.fencingToken || Number(session['expires_at']) <= now ||
          !['creating', 'ready', 'transferring', 'running'].includes(String(session['state']))) {
        throw new Error('workspace snapshot store: manifest does not belong to the current active workspace fence')
      }
      const prior = query(db, 'SELECT owner_id, lease_id, fencing_token, manifest_json, manifest_sha256 FROM workspace_snapshots WHERE workspace_id = ? AND snapshot_id = ?', [workspaceId, manifest.snapshotId])[0]
      if (prior) {
        const same = String(prior['owner_id']) === ownerId && String(prior['lease_id']) === leaseId &&
          Number(prior['fencing_token']) === input.fencingToken && String(prior['manifest_json']) === json &&
          String(prior['manifest_sha256']) === manifestHash
        if (!same) throw new Error('workspace snapshot store: snapshot ID already exists with different manifest or fence')
        return
      }
      db.run(
        'INSERT INTO workspace_snapshots (workspace_id, snapshot_id, project_id, task_id, owner_id, lease_id, fencing_token, manifest_json, manifest_sha256, total_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [workspaceId, manifest.snapshotId, manifest.projectId, manifest.taskId, ownerId, leaseId, input.fencingToken, json, manifestHash, manifest.totalBytes, createdAt],
      )
    })
  }

  async get(workspaceIdValue: string, snapshotIdValue: string): Promise<WorkspaceSnapshotManifest | undefined> {
    const workspaceId = required('workspaceId', workspaceIdValue)
    const snapshotId = required('snapshotId', snapshotIdValue)
    await this.ready()
    return this.database.read((db) => {
      const row = query(db, 'SELECT manifest_json, manifest_sha256 FROM workspace_snapshots WHERE workspace_id = ? AND snapshot_id = ?', [workspaceId, snapshotId])[0]
      if (!row) return undefined
      const json = String(row['manifest_json'])
      const digest = createHash('sha256').update(json, 'utf8').digest('hex')
      if (digest !== String(row['manifest_sha256'])) throw new Error('workspace snapshot store: persisted manifest record checksum mismatch')
      let manifest: WorkspaceSnapshotManifest
      try { manifest = JSON.parse(json) as WorkspaceSnapshotManifest }
      catch { throw new Error('workspace snapshot store: persisted manifest JSON is corrupt') }
      if (!manifest || manifest.snapshotId !== snapshotId || workspaceManifestSha256(manifest) !== manifest.manifestSha256) {
        throw new Error('workspace snapshot store: persisted manifest payload digest mismatch')
      }
      return manifest
    })
  }

  async list(workspaceIdValue: string, limit = 20): Promise<readonly WorkspaceSnapshotManifest[]> {
    const workspaceId = required('workspaceId', workspaceIdValue)
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new RangeError('workspace snapshot store: list limit must be from 1 to 100')
    await this.ready()
    return this.database.read((db) => {
      const statement = db.prepare(
        'SELECT snapshot_id, manifest_json, manifest_sha256 FROM workspace_snapshots WHERE workspace_id = ? ORDER BY created_at DESC, snapshot_id DESC LIMIT ?',
      )
      try {
        statement.bind([workspaceId, limit])
        const manifests: WorkspaceSnapshotManifest[] = []
        while (statement.step()) {
          const row = statement.getAsObject()
          const snapshotId = required('snapshotId', String(row['snapshot_id']))
          const json = String(row['manifest_json'])
          const digest = createHash('sha256').update(json, 'utf8').digest('hex')
          if (digest !== String(row['manifest_sha256'])) {
            throw new Error('workspace snapshot store: persisted manifest record checksum mismatch')
          }
          let manifest: WorkspaceSnapshotManifest
          try { manifest = JSON.parse(json) as WorkspaceSnapshotManifest }
          catch { throw new Error('workspace snapshot store: persisted manifest JSON is corrupt') }
          if (!manifest || manifest.snapshotId !== snapshotId ||
              workspaceManifestSha256(manifest) !== manifest.manifestSha256) {
            throw new Error('workspace snapshot store: persisted manifest payload digest mismatch')
          }
          manifests.push(manifest)
        }
        return manifests
      } finally {
        statement.free()
      }
    })
  }

  async delete(input: {
    readonly workspaceId: string
    readonly snapshotId: string
    readonly ownerId: string
    readonly leaseId: string
    readonly fencingToken: number
  }): Promise<boolean> {
    const workspaceId = required('workspaceId', input.workspaceId)
    const snapshotId = required('snapshotId', input.snapshotId)
    const ownerId = required('ownerId', input.ownerId)
    const leaseId = required('leaseId', input.leaseId)
    positiveFence(input.fencingToken)
    const now = this.now()
    if (!Number.isSafeInteger(now) || now < 0) throw new RangeError('workspace snapshot store: clock must return a non-negative safe integer')
    await this.ready()
    return this.database.transaction((db) => {
      const session = query(db, `SELECT s.owner_id, s.lease_id, s.fencing_token, s.expires_at, s.state\n        FROM workspace_sessions s JOIN resource_leases l ON l.lease_id = s.lease_id\n        WHERE s.workspace_id = ? AND l.owner_id = s.owner_id AND l.fencing_token = s.fencing_token\n          AND l.state = 'active' AND l.expires_at > ?`, [workspaceId, now])[0]
      if (!session || String(session['owner_id']) !== ownerId || String(session['lease_id']) !== leaseId ||
          Number(session['fencing_token']) !== input.fencingToken || Number(session['expires_at']) <= now ||
          !['ready', 'transferring'].includes(String(session['state']))) {
        throw new Error('workspace snapshot store: stale owner cannot delete snapshot metadata')
      }
      const checkpoint = query(db, 'SELECT snapshot_id FROM workspace_checkpoints WHERE workspace_id = ?', [workspaceId])[0]
      if (checkpoint && String(checkpoint['snapshot_id']) === snapshotId) {
        throw new Error('workspace snapshot store: cannot delete the snapshot referenced by the current checkpoint')
      }
      const prior = query(db, 'SELECT snapshot_id FROM workspace_snapshots WHERE workspace_id = ? AND snapshot_id = ?', [workspaceId, snapshotId])[0]
      if (!prior) return false
      db.run('DELETE FROM workspace_snapshots WHERE workspace_id = ? AND snapshot_id = ?', [workspaceId, snapshotId])
      return true
    })
  }
  async getCheckpoint(workspaceIdValue: string): Promise<WorkspaceCheckpoint | undefined> {
    const workspaceId = required('workspaceId', workspaceIdValue)
    await this.ready()
    return this.database.read((db) => {
      const row = query(db, 'SELECT * FROM workspace_checkpoints WHERE workspace_id = ?', [workspaceId])[0]
      if (!row) return undefined
      const json = String(row['checkpoint_json'])
      const digest = createHash('sha256').update(json, 'utf8').digest('hex')
      if (digest !== String(row['checkpoint_sha256'])) throw new Error('workspace checkpoint store: persisted checkpoint checksum mismatch')
      let checkpoint: WorkspaceCheckpoint
      try { checkpoint = JSON.parse(json) as WorkspaceCheckpoint }
      catch { throw new Error('workspace checkpoint store: persisted checkpoint JSON is corrupt') }
      if (!checkpoint || checkpoint.workspaceId !== workspaceId ||
          !Number.isSafeInteger(checkpoint.generation) || checkpoint.generation < 1 ||
          required('projectId', checkpoint.projectId) === '' ||
          required('taskId', checkpoint.taskId) === '' ||
          required('sessionId', checkpoint.sessionId) === '' ||
          required('snapshotId', checkpoint.snapshotId) === '' ||
          Number(row['generation']) !== checkpoint.generation ||
          String(row['project_id']) !== checkpoint.projectId ||
          String(row['task_id']) !== checkpoint.taskId ||
          String(row['session_id']) !== checkpoint.sessionId ||
          String(row['snapshot_id']) !== checkpoint.snapshotId) {
        throw new Error('workspace checkpoint store: persisted checkpoint payload or indexed columns are invalid')
      }
      const createdAt = canonicalTime(checkpoint.createdAt)
      const expiresAt = canonicalTime(checkpoint.expiresAt)
      const now = this.now()
      if (!Number.isSafeInteger(now) || now < 0 || createdAt > now || expiresAt <= now ||
          expiresAt <= createdAt || expiresAt - createdAt > MAX_CHECKPOINT_RETENTION_MS) {
        throw new Error('workspace checkpoint store: persisted checkpoint is expired or has invalid timestamps')
      }
      return checkpoint
    })
  }

  async advance(input: {
    readonly checkpoint: WorkspaceCheckpoint
    readonly expectedGeneration: number
    readonly ownerId: string
    readonly leaseId: string
    readonly fencingToken: number
  }): Promise<boolean> {
    const checkpoint = input.checkpoint
    const workspaceId = required('workspaceId', checkpoint?.workspaceId)
    const ownerId = required('ownerId', input.ownerId)
    const leaseId = required('leaseId', input.leaseId)
    positiveFence(input.fencingToken)
    if (!Number.isSafeInteger(input.expectedGeneration) || input.expectedGeneration < 0 ||
        !checkpoint || !Number.isSafeInteger(checkpoint.generation) ||
        checkpoint.generation !== input.expectedGeneration + 1) {
      throw new TypeError('workspace checkpoint store: invalid checkpoint generation')
    }
    for (const [name, value] of [['projectId', checkpoint.projectId], ['taskId', checkpoint.taskId],
      ['sessionId', checkpoint.sessionId], ['snapshotId', checkpoint.snapshotId]] as const) required(name, value)
    const createdAt = canonicalTime(checkpoint.createdAt)
    const expiresAt = canonicalTime(checkpoint.expiresAt)
    const now = this.now()
    if (!Number.isSafeInteger(now) || now < 0 || createdAt > now || expiresAt <= now ||
        expiresAt - createdAt > MAX_CHECKPOINT_RETENTION_MS) {
      throw new RangeError('workspace checkpoint store: invalid checkpoint timestamps')
    }
    const json = JSON.stringify(checkpoint)
    const digest = createHash('sha256').update(json, 'utf8').digest('hex')
    await this.ready()
    return this.database.transaction((db) => {
      const session = query(db, `SELECT s.project_id, s.task_id, s.session_id, s.owner_id, s.lease_id, s.fencing_token, s.expires_at, s.state
        FROM workspace_sessions s JOIN resource_leases l ON l.lease_id = s.lease_id
        WHERE s.workspace_id = ? AND l.owner_id = s.owner_id AND l.fencing_token = s.fencing_token
          AND l.state = 'active' AND l.expires_at > ?`, [workspaceId, now])[0]
      if (!session || String(session['project_id']) !== checkpoint.projectId ||
          String(session['task_id']) !== checkpoint.taskId || String(session['session_id']) !== checkpoint.sessionId ||
          String(session['owner_id']) !== ownerId || String(session['lease_id']) !== leaseId ||
          Number(session['fencing_token']) !== input.fencingToken || Number(session['expires_at']) <= now ||
          !['creating', 'transferring', 'running'].includes(String(session['state']))) {
        throw new Error('workspace checkpoint store: current active workspace fence is required')
      }
      const snapshot = query(db, `SELECT project_id, task_id, owner_id, lease_id, fencing_token
        FROM workspace_snapshots WHERE workspace_id = ? AND snapshot_id = ?`,
      [workspaceId, checkpoint.snapshotId])[0]
      if (!snapshot || String(snapshot['project_id']) !== checkpoint.projectId ||
          String(snapshot['task_id']) !== checkpoint.taskId || String(snapshot['owner_id']) !== ownerId ||
          String(snapshot['lease_id']) !== leaseId || Number(snapshot['fencing_token']) !== input.fencingToken) {
        throw new Error('workspace checkpoint store: checkpoint must reference a snapshot saved by the current fence')
      }
      const prior = query(db, 'SELECT generation FROM workspace_checkpoints WHERE workspace_id = ?', [workspaceId])[0]
      const actualGeneration = Number(prior?.['generation'] ?? 0)
      if (actualGeneration !== input.expectedGeneration) return false
      if (prior) {
        db.run(`UPDATE workspace_checkpoints SET project_id = ?, task_id = ?, session_id = ?, snapshot_id = ?,
          generation = ?, checkpoint_json = ?, checkpoint_sha256 = ?, owner_id = ?, lease_id = ?,
          fencing_token = ?, updated_at = ? WHERE workspace_id = ? AND generation = ?`,
        [checkpoint.projectId, checkpoint.taskId, checkpoint.sessionId, checkpoint.snapshotId,
          checkpoint.generation, json, digest, ownerId, leaseId, input.fencingToken, now,
          workspaceId, input.expectedGeneration])
      } else {
        db.run(`INSERT INTO workspace_checkpoints
          (workspace_id, project_id, task_id, session_id, snapshot_id, generation, checkpoint_json,
           checkpoint_sha256, owner_id, lease_id, fencing_token, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [workspaceId, checkpoint.projectId, checkpoint.taskId, checkpoint.sessionId, checkpoint.snapshotId,
          checkpoint.generation, json, digest, ownerId, leaseId, input.fencingToken, now])
      }
      return true
    })
  }

}
