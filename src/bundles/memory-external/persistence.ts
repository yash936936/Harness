import { SQLiteDatabase, type SQLiteConnection, type SQLiteValue } from '../../util/sqlite.js'
import { BUDGET_RESERVATION_MIGRATIONS } from '../app-core/budgets.js'
import { ExternalMemoryError } from './types.js'

export interface ExternalMemoryStoredSettings {
  readonly transport: 'agm-rest' | 'mcp-http'
  readonly endpoint: string
  readonly keyRef: string
  readonly searchTool?: string
  readonly writeTool?: string
  readonly enabled: boolean
  readonly consented: boolean
  readonly autoWriteSummaries: boolean
  readonly lastTestedAt: string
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

function validSettings(value: unknown): value is ExternalMemoryStoredSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const v = value as Record<string, unknown>
  return (v.transport === 'agm-rest' || v.transport === 'mcp-http') &&
    typeof v.endpoint === 'string' && v.endpoint.length <= 512 &&
    typeof v.keyRef === 'string' && v.keyRef.length <= 256 &&
    (v.searchTool === undefined || (typeof v.searchTool === 'string' && v.searchTool.length <= 64)) &&
    (v.writeTool === undefined || (typeof v.writeTool === 'string' && v.writeTool.length <= 64)) &&
    typeof v.enabled === 'boolean' && typeof v.consented === 'boolean' &&
    typeof v.autoWriteSummaries === 'boolean' && typeof v.lastTestedAt === 'string'
}

export class ExternalMemorySQLiteStore {
  private readonly database: SQLiteDatabase
  private readyPromise?: Promise<void>

  constructor(private readonly options: { databasePath: string; projectId: string }) {
    if (!/^[A-Za-z0-9_.-]{1,128}$/.test(options.projectId)) throw new TypeError('external memory store: invalid projectId')
    if (!options.databasePath.trim()) throw new TypeError('external memory store: databasePath is required')
    this.database = new SQLiteDatabase(options.databasePath, BUDGET_RESERVATION_MIGRATIONS)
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

  async get(): Promise<ExternalMemoryStoredSettings | undefined> {
    await this.ready()
    return this.database.read((db) => {
      const row = rows(db, 'SELECT settings_json FROM external_memory_settings WHERE project_id=?', [this.options.projectId])[0]
      if (!row) return undefined
      let parsed: unknown
      try { parsed = JSON.parse(String(row['settings_json'])) as unknown } catch { throw new ExternalMemoryError('external memory store: settings JSON is malformed') }
      if (!validSettings(parsed)) throw new ExternalMemoryError('external memory store: settings are invalid')
      return Object.freeze(parsed)
    })
  }

  async save(settings: ExternalMemoryStoredSettings): Promise<void> {
    if (!validSettings(settings)) throw new ExternalMemoryError('external memory store: settings are invalid')
    const serialized = JSON.stringify(settings)
    if (serialized.length > 8192 || /"(?:apiKey|secret|password|authorization|token)"\s*:/i.test(serialized)) {
      throw new ExternalMemoryError('external memory store: settings exceed the bound or contain secret fields')
    }
    await this.ready()
    await this.database.transaction((db) => {
      db.run(`INSERT INTO external_memory_settings (project_id,settings_json,updated_at)
        VALUES (?,?,?) ON CONFLICT(project_id) DO UPDATE SET settings_json=excluded.settings_json,updated_at=excluded.updated_at`,
      [this.options.projectId, serialized, new Date().toISOString()])
    })
  }

  async delete(): Promise<void> {
    await this.ready()
    await this.database.transaction((db) => {
      db.run('DELETE FROM external_memory_settings WHERE project_id=?', [this.options.projectId])
    })
  }
}
