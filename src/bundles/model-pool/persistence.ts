/** Shared SQLite persistence for provider health and model-pool budget reservations. */
import { randomUUID } from 'node:crypto'
import { SQLiteDatabase, type SQLiteConnection, type SQLiteValue } from '../../util/sqlite.js'
import { BUDGET_RESERVATION_MIGRATIONS } from '../app-core/budgets.js'
import type { ModelPoolEntryHealth } from './types.js'

export interface ModelPoolPersistenceOptions {
  readonly databasePath: string
  readonly projectId: string
  readonly now?: () => number
  readonly reservationTtlMs?: number
}

export interface ModelPoolBudgetReservationInput {
  readonly entryId: string
  readonly taskId?: string
  readonly inputTokens: number
  readonly outputTokens: number
  readonly costUsd: number
  readonly maxTokensPerTask?: number
  readonly maxTokensPerDay?: number
  readonly maxCostUsdPerTask?: number
  readonly maxCostUsdPerDay?: number
}

export interface ModelPoolStoredProviderEntry {
  readonly id: string
  readonly label: string
  readonly provider: string
  readonly providerKind: 'openai' | 'openrouter'
  readonly model: string
  readonly tier: 'small' | 'medium' | 'large'
  readonly roles: readonly string[]
  readonly capabilities: readonly string[]
  readonly dataClasses: readonly string[]
  readonly priority: number
  readonly enabled: boolean
  readonly baseUrl: string
  readonly host: string
  readonly keyRef: string
  readonly hostAllowlist: readonly string[]
  readonly bindingConsent: boolean
  readonly hostConsented: boolean
  readonly perMinute?: number
  readonly perDay?: number
  readonly maxConcurrent?: number
  readonly maxPending?: number
  readonly maxContextTokens?: number
  readonly maxOutputTokens?: number
  readonly maxTokensPerTask?: number
  readonly maxTokensPerDay?: number
  readonly maxCostUsdPerTask?: number
  readonly maxCostUsdPerDay?: number
  readonly inputCostUsdPerMillionTokens?: number
  readonly outputCostUsdPerMillionTokens?: number
  readonly lastTestedAt?: string
  readonly lastTestLatencyMs?: number
}

export interface ModelPoolPersistedSettings {
  readonly enabled: boolean
  readonly policyVersion: number
  readonly defaultTier: 'small' | 'medium' | 'large'
  readonly minimumTier: 'small' | 'medium' | 'large'
  readonly maximumTier: 'small' | 'medium' | 'large'
  readonly maxFailovers: number
  readonly maxEscalations: number
  readonly maxWaitMs: number
  readonly failoverEnabled: boolean
  readonly escalationEnabled: boolean
}

export interface ModelPoolBudgetSettlement {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly costUsd: number
}

export class ModelPoolPersistenceError extends Error {
  override name = 'ModelPoolPersistenceError'
}

export class ModelPoolPersistentBudgetError extends ModelPoolPersistenceError {
  override name = 'ModelPoolPersistentBudgetError'
}

export interface ModelPoolBudgetReservation {
  readonly reservationId: string
  readonly entryId: string
  readonly scope: 'task' | 'day'
  readonly scopeKey: string
  readonly metric: 'tokens' | 'usd_micros'
}

function rows(db: SQLiteConnection, sql: string, values: readonly SQLiteValue[] = []): Record<string, unknown>[] {
  const statement = db.prepare(sql)
  try {
    if (values.length) statement.bind(values)
    const result: Record<string, unknown>[] = []
    while (statement.step()) result.push(statement.getAsObject())
    return result
  } finally { statement.free() }
}

function finiteNonNegative(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`modelPool persistence: ${name} must be finite and non-negative`)
  return value
}

function validId(value: string, name: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new TypeError(`modelPool persistence: ${name} is invalid`)
  }
  return value
}

function healthRow(row: Record<string, unknown>): ModelPoolEntryHealth {
  return Object.freeze({
    state: String(row['state']) as ModelPoolEntryHealth['state'],
    consecutiveFailures: Number(row['consecutive_failures']),
    ...(row['last_failure_at'] ? { lastFailureAt: String(row['last_failure_at']) } : {}),
    ...(row['retry_at'] ? { retryAt: String(row['retry_at']) } : {}),
    ...(row['last_success_at'] ? { lastSuccessAt: String(row['last_success_at']) } : {}),
    ...(row['average_latency_ms'] !== null && row['average_latency_ms'] !== undefined ? { averageLatencyMs: Number(row['average_latency_ms']) } : {}),
    ...(row['last_failure_kind'] ? { lastFailureKind: String(row['last_failure_kind']) as ModelPoolEntryHealth['lastFailureKind'] } : {}),
  })
}

export class ModelPoolSQLiteStore {
  private readonly database: SQLiteDatabase
  private readonly now: () => number
  private readonly reservationTtlMs: number
  private readyPromise?: Promise<void>

  constructor(private readonly options: ModelPoolPersistenceOptions) {
    validId(options.projectId, 'projectId')
    if (typeof options.databasePath !== 'string' || !options.databasePath.trim()) throw new TypeError('modelPool persistence: databasePath is required')
    this.now = options.now ?? Date.now
    this.reservationTtlMs = options.reservationTtlMs ?? 30 * 60_000
    if (!Number.isSafeInteger(this.reservationTtlMs) || this.reservationTtlMs < 1_000 || this.reservationTtlMs > 24 * 60 * 60_000) {
      throw new RangeError('modelPool persistence: reservationTtlMs must be from 1000 ms to 24 hours')
    }
    this.database = new SQLiteDatabase(options.databasePath, BUDGET_RESERVATION_MIGRATIONS)
  }

  async ready(): Promise<void> {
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

  async listProviderEntries(): Promise<readonly ModelPoolStoredProviderEntry[]> {
    await this.ready()
    return this.database.read((db) => {
      const result: ModelPoolStoredProviderEntry[] = []
      for (const row of rows(db, 'SELECT entry_json FROM model_pool_provider_entries WHERE project_id=? ORDER BY entry_id LIMIT 32', [this.options.projectId])) {
        let parsed: unknown
        try { parsed = JSON.parse(String(row['entry_json'])) as unknown } catch { throw new ModelPoolPersistenceError('modelPool: stored provider metadata is malformed') }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof (parsed as Record<string, unknown>)['id'] !== 'string') {
          throw new ModelPoolPersistenceError('modelPool: stored provider metadata is invalid')
        }
        result.push(Object.freeze(parsed as ModelPoolStoredProviderEntry))
      }
      return Object.freeze(result)
    })
  }

  async saveProviderEntry(entry: ModelPoolStoredProviderEntry): Promise<void> {
    validId(entry.id, 'entry.id')
    const serialized = JSON.stringify(entry)
    if (serialized.length > 32_768 || /"(?:apiKey|secret|password|authorization|bearerToken)"\s*:/i.test(serialized)) {
      throw new ModelPoolPersistenceError('modelPool: provider metadata exceeds its bound or contains a secret field')
    }
    await this.ready()
    await this.database.transaction((db) => {
      db.run(`INSERT INTO model_pool_provider_entries (project_id,entry_id,entry_json,updated_at)
        VALUES (?,?,?,?) ON CONFLICT(project_id,entry_id) DO UPDATE SET entry_json=excluded.entry_json,updated_at=excluded.updated_at`,
      [this.options.projectId,entry.id,serialized,new Date(this.now()).toISOString()])
    })
  }

  async deleteProviderEntry(entryId: string): Promise<boolean> {
    validId(entryId, 'entryId')
    await this.ready()
    return this.database.transaction((db) => {
      db.run('DELETE FROM model_pool_provider_entries WHERE project_id=? AND entry_id=?', [this.options.projectId,entryId])
      return true
    })
  }

  async getSettings(): Promise<ModelPoolPersistedSettings | undefined> {
    await this.ready()
    return this.database.read((db) => {
      const row = rows(db, 'SELECT settings_json FROM model_pool_settings WHERE project_id=?', [this.options.projectId])[0]
      if (!row) return undefined
      try { return Object.freeze(JSON.parse(String(row['settings_json'])) as ModelPoolPersistedSettings) }
      catch { throw new ModelPoolPersistenceError('modelPool: persisted settings are malformed') }
    })
  }

  async saveSettings(settings: ModelPoolPersistedSettings): Promise<void> {
    if (!settings || typeof settings.enabled !== 'boolean' ||
        !['small','medium','large'].includes(settings.defaultTier) ||
        !['small','medium','large'].includes(settings.minimumTier) ||
        !['small','medium','large'].includes(settings.maximumTier) ||
        !Number.isSafeInteger(settings.policyVersion) || settings.policyVersion < 1 ||
        !Number.isSafeInteger(settings.maxFailovers) || settings.maxFailovers < 0 || settings.maxFailovers > 32 ||
        !Number.isSafeInteger(settings.maxEscalations) || settings.maxEscalations < 0 || settings.maxEscalations > 32 ||
        !Number.isSafeInteger(settings.maxWaitMs) || settings.maxWaitMs < 0 || settings.maxWaitMs > 60_000 ||
        typeof settings.failoverEnabled !== 'boolean' || typeof settings.escalationEnabled !== 'boolean') {
      throw new ModelPoolPersistenceError('modelPool: persisted settings are invalid')
    }
    const serialized = JSON.stringify(settings)
    await this.ready()
    await this.database.transaction((db) => {
      db.run(`INSERT INTO model_pool_settings (project_id,settings_json,updated_at)
        VALUES (?,?,?) ON CONFLICT(project_id) DO UPDATE SET settings_json=excluded.settings_json,updated_at=excluded.updated_at`,
      [this.options.projectId,serialized,new Date(this.now()).toISOString()])
    })
  }

  async getHealth(entryId: string): Promise<ModelPoolEntryHealth | undefined> {
    validId(entryId, 'entryId')
    await this.ready()
    return this.database.read((db) => {
      const row = rows(db, 'SELECT * FROM model_pool_entry_health WHERE project_id = ? AND entry_id = ?', [this.options.projectId, entryId])[0]
      return row ? healthRow(row) : undefined
    })
  }

  async listHealth(): Promise<Readonly<Record<string, ModelPoolEntryHealth>>> {
    await this.ready()
    return this.database.read((db) => {
      const result: Record<string, ModelPoolEntryHealth> = {}
      for (const row of rows(db, 'SELECT * FROM model_pool_entry_health WHERE project_id = ?', [this.options.projectId])) {
        result[String(row['entry_id'])] = healthRow(row)
      }
      return Object.freeze(result)
    })
  }

  async saveHealth(entryId: string, health: ModelPoolEntryHealth): Promise<void> {
    validId(entryId, 'entryId')
    if (!health || !['ready', 'cooling', 'exhausted', 'blocked', 'disabled'].includes(health.state) ||
        (health.lastFailureKind !== undefined && !['rate_limit','server','network','timeout','quota','auth','payment','budget','invalid_request','config','consent','cancelled','unknown'].includes(health.lastFailureKind)) ||
        !Number.isSafeInteger(health.consecutiveFailures) || health.consecutiveFailures < 0 ||
        (health.averageLatencyMs !== undefined && (!Number.isFinite(health.averageLatencyMs) || health.averageLatencyMs < 0))) {
      throw new TypeError('modelPool persistence: provider health snapshot is invalid')
    }
    await this.ready()
    const now = new Date(this.now()).toISOString()
    await this.database.transaction((db) => {
      db.run(`INSERT INTO model_pool_entry_health
        (project_id, entry_id, state, consecutive_failures, last_failure_at, retry_at, last_success_at, average_latency_ms, last_failure_kind, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id, entry_id) DO UPDATE SET
          state=excluded.state, consecutive_failures=excluded.consecutive_failures,
          last_failure_at=excluded.last_failure_at, retry_at=excluded.retry_at,
          last_success_at=excluded.last_success_at, average_latency_ms=excluded.average_latency_ms,
          last_failure_kind=excluded.last_failure_kind, updated_at=excluded.updated_at`,
      [this.options.projectId, entryId, health.state, health.consecutiveFailures, health.lastFailureAt ?? null,
        health.retryAt ?? null, health.lastSuccessAt ?? null, health.averageLatencyMs ?? null, health.lastFailureKind ?? null, now])
    })
  }

  async reserveBudget(input: ModelPoolBudgetReservationInput): Promise<readonly ModelPoolBudgetReservation[]> {
    validId(input.entryId, 'entryId')
    const taskId = input.taskId ? validId(input.taskId, 'taskId') : undefined
    const inputTokens = finiteNonNegative(input.inputTokens, 'inputTokens')
    const outputTokens = finiteNonNegative(input.outputTokens, 'outputTokens')
    const estimatedTokens = inputTokens + outputTokens
    const estimatedCostMicros = Math.ceil(finiteNonNegative(input.costUsd, 'costUsd') * 1_000_000)
    if (!Number.isSafeInteger(estimatedTokens) || !Number.isSafeInteger(estimatedCostMicros)) throw new RangeError('modelPool persistence: estimated usage exceeds safe range')
    const day = new Date(this.now()).toISOString().slice(0, 10)
    const specs: Array<{scope:'task'|'day';scopeKey:string;metric:'tokens'|'usd_micros';amount:number;limit:number}> = []
    if (input.maxTokensPerTask !== undefined) {
      if (!taskId) throw new ModelPoolPersistentBudgetError('modelPool: taskId is required for per-task model budgets')
      specs.push({ scope:'task', scopeKey:taskId, metric:'tokens', amount:estimatedTokens, limit:finiteNonNegative(input.maxTokensPerTask,'maxTokensPerTask') })
    }
    if (input.maxTokensPerDay !== undefined) specs.push({ scope:'day', scopeKey:day, metric:'tokens', amount:estimatedTokens, limit:finiteNonNegative(input.maxTokensPerDay,'maxTokensPerDay') })
    if (input.maxCostUsdPerTask !== undefined) {
      if (!taskId) throw new ModelPoolPersistentBudgetError('modelPool: taskId is required for per-task model budgets')
      specs.push({ scope:'task', scopeKey:taskId, metric:'usd_micros', amount:estimatedCostMicros, limit:Math.floor(finiteNonNegative(input.maxCostUsdPerTask,'maxCostUsdPerTask')*1_000_000) })
    }
    if (input.maxCostUsdPerDay !== undefined) specs.push({ scope:'day', scopeKey:day, metric:'usd_micros', amount:estimatedCostMicros, limit:Math.floor(finiteNonNegative(input.maxCostUsdPerDay,'maxCostUsdPerDay')*1_000_000) })
    if (!specs.length) return Object.freeze([])
    await this.ready()
    const now = this.now()
    const expiresAt = now + this.reservationTtlMs
    return this.database.transaction((db) => {
      db.run("UPDATE model_pool_budget_reservations SET state='expired', updated_at=? WHERE state='reserved' AND expires_at<=?", [now, now])
      const reservations: ModelPoolBudgetReservation[] = []
      for (const spec of specs) {
        const key = [this.options.projectId,input.entryId,spec.scope,spec.scopeKey,spec.metric]
        const usage = rows(db, 'SELECT committed_amount, hard_limit FROM model_pool_budget_usage WHERE project_id=? AND entry_id=? AND scope=? AND scope_key=? AND metric=?', key)[0]
        if (usage && Number(usage['hard_limit']) !== spec.limit) throw new ModelPoolPersistenceError('modelPool: a persisted budget limit changed; reconcile the existing usage before changing this limit')
        if (!usage) db.run('INSERT INTO model_pool_budget_usage (project_id,entry_id,scope,scope_key,metric,committed_amount,hard_limit) VALUES (?,?,?,?,?,0,?)', [...key,spec.limit])
        const committed = usage ? Number(usage['committed_amount']) : 0
        const reserved = rows(db, "SELECT COALESCE(SUM(reserved_amount),0) AS total FROM model_pool_budget_reservations WHERE project_id=? AND entry_id=? AND scope=? AND scope_key=? AND metric=? AND state='reserved' AND expires_at>?", [...key,now])[0]
        if (committed + Number(reserved?.['total'] ?? 0) + spec.amount > spec.limit) {
          throw new ModelPoolPersistentBudgetError(`modelPool: persisted ${spec.scope} ${spec.metric} budget exceeded`)
        }
        const reservationId = randomUUID()
        db.run(`INSERT INTO model_pool_budget_reservations
          (reservation_id,project_id,entry_id,scope,scope_key,metric,reserved_amount,state,expires_at,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,'reserved',?,?,?)`,
        [reservationId,this.options.projectId,input.entryId,spec.scope,spec.scopeKey,spec.metric,spec.amount,expiresAt,now,now])
        reservations.push({ reservationId, entryId:input.entryId, scope:spec.scope, scopeKey:spec.scopeKey, metric:spec.metric })
      }
      return Object.freeze(reservations)
    })
  }

  async settleBudget(reservations: readonly ModelPoolBudgetReservation[], usage: ModelPoolBudgetSettlement): Promise<void> {
    if (!reservations.length) return
    const tokens = finiteNonNegative(usage.inputTokens,'actual inputTokens') + finiteNonNegative(usage.outputTokens,'actual outputTokens')
    const costMicros = Math.ceil(finiteNonNegative(usage.costUsd,'actual costUsd')*1_000_000)
    await this.ready()
    const now = this.now()
    await this.database.transaction((db) => {
      for (const reservation of reservations) {
        const row = rows(db, 'SELECT state FROM model_pool_budget_reservations WHERE reservation_id=? AND project_id=?', [reservation.reservationId,this.options.projectId])[0]
        if (!row || !['reserved', 'expired'].includes(String(row['state']))) throw new ModelPoolPersistenceError('modelPool: budget reservation is missing or already finalized')
        const actual = reservation.metric === 'tokens' ? tokens : costMicros
        db.run('UPDATE model_pool_budget_reservations SET state=\'settled\',actual_amount=?,updated_at=? WHERE reservation_id=?', [actual,now,reservation.reservationId])
        db.run(`UPDATE model_pool_budget_usage SET committed_amount=committed_amount+?
          WHERE project_id=? AND entry_id=? AND scope=? AND scope_key=? AND metric=?`,
        [actual,this.options.projectId,reservation.entryId,reservation.scope,reservation.scopeKey,reservation.metric])
      }
    })
  }

  async clearTask(taskId: string): Promise<void> {
    validId(taskId, 'taskId')
    await this.ready()
    await this.database.transaction((db) => {
      const active = rows(db, "SELECT COUNT(*) AS count FROM model_pool_budget_reservations WHERE project_id=? AND scope='task' AND scope_key=? AND state='reserved' AND expires_at>?", [this.options.projectId,taskId,this.now()])[0]
      if (Number(active?.['count'] ?? 0) > 0) throw new ModelPoolPersistenceError('modelPool: cannot clear task budgets while provider attempts are still reserved')
      db.run("DELETE FROM model_pool_budget_reservations WHERE project_id=? AND scope='task' AND scope_key=?", [this.options.projectId,taskId])
      db.run("DELETE FROM model_pool_budget_usage WHERE project_id=? AND scope='task' AND scope_key=?", [this.options.projectId,taskId])
    })
  }

  async releaseBudget(reservations: readonly ModelPoolBudgetReservation[]): Promise<void> {
    if (!reservations.length) return
    await this.ready()
    const now = this.now()
    await this.database.transaction((db) => {
      for (const reservation of reservations) db.run("UPDATE model_pool_budget_reservations SET state='released',updated_at=? WHERE reservation_id=? AND project_id=? AND state='reserved'", [now,reservation.reservationId,this.options.projectId])
    })
  }
}
