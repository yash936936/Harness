import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ModelPoolSQLiteStore, ModelPoolPersistentBudgetError } from '../src/bundles/model-pool/persistence.js'
import { BUDGET_RESERVATION_MIGRATIONS } from '../src/bundles/app-core/budgets.js'
import { SQLiteDatabase } from '../src/util/sqlite.js'

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'harness-model-pool-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('model pool SQLite persistence', () => {
  it('extends an existing version-16 project database with the shared migration ledger', async () => {
    const path = join(tempDir(), 'project.sqlite')
    const legacy = new SQLiteDatabase(path, BUDGET_RESERVATION_MIGRATIONS.slice(0, 16))
    await legacy.apply(await legacy.plan())
    const store = new ModelPoolSQLiteStore({ databasePath: path, projectId: 'project-a' })
    await expect(store.listHealth()).resolves.toEqual({})
    await store.saveHealth('small-openai', { state: 'ready', consecutiveFailures: 0 })
    await expect(store.getHealth('small-openai')).resolves.toMatchObject({ state: 'ready' })
  })

  it('persists provider health across store instances', async () => {
    const path = join(tempDir(), 'project.sqlite')
    const first = new ModelPoolSQLiteStore({ databasePath: path, projectId: 'project-a' })
    const health = {
      state: 'cooling' as const, consecutiveFailures: 2,
      lastFailureAt: '2026-12-29T10:00:00.000Z',
      retryAt: '2026-12-29T10:00:05.000Z',
      lastFailureKind: 'network' as const,
    }
    await first.saveHealth('small-openai', health)
    const second = new ModelPoolSQLiteStore({ databasePath: path, projectId: 'project-a' })
    await expect(second.getHealth('small-openai')).resolves.toMatchObject(health)
    await expect(second.getHealth('other-project-entry')).resolves.toBeUndefined()
  })

  it('reserves daily token and USD budgets atomically across store instances', async () => {
    const path = join(tempDir(), 'project.sqlite')
    const first = new ModelPoolSQLiteStore({ databasePath: path, projectId: 'project-a' })
    const second = new ModelPoolSQLiteStore({ databasePath: path, projectId: 'project-a' })
    const base = {
      entryId: 'small-openai', taskId: 'task-a', inputTokens: 30, outputTokens: 20, costUsd: 0.0002,
      maxTokensPerTask: 100, maxTokensPerDay: 100, maxCostUsdPerTask: 0.001, maxCostUsdPerDay: 0.001,
    }
    const held = await first.reserveBudget(base)
    await expect(second.reserveBudget({ ...base, taskId: 'task-b', inputTokens: 60, outputTokens: 50 }))
      .rejects.toBeInstanceOf(ModelPoolPersistentBudgetError)
    await first.settleBudget(held, { inputTokens: 30, outputTokens: 20, costUsd: 0.0002 })
    await expect(second.reserveBudget({ ...base, taskId: 'task-c', inputTokens: 40, outputTokens: 40 }))
      .rejects.toBeInstanceOf(ModelPoolPersistentBudgetError)
  })

  it('serializes competing reservations against one shared daily ceiling', async () => {
    const path = join(tempDir(), 'project.sqlite')
    const first = new ModelPoolSQLiteStore({ databasePath: path, projectId: 'project-a' })
    const second = new ModelPoolSQLiteStore({ databasePath: path, projectId: 'project-a' })
    const base = {
      entryId: 'small-openai', inputTokens: 40, outputTokens: 20, costUsd: 0,
      maxTokensPerDay: 100,
    }
    const outcomes = await Promise.allSettled([
      first.reserveBudget({ ...base, taskId: 'task-one' }),
      second.reserveBudget({ ...base, taskId: 'task-two' }),
    ])
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(outcomes.filter((result) => result.status === 'rejected')).toHaveLength(1)
    const rejected = outcomes.find((result) => result.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toBeInstanceOf(ModelPoolPersistentBudgetError)
  })

  it('releases reservations when provider dispatch is cancelled before execution', async () => {
    const path = join(tempDir(), 'project.sqlite')
    const first = new ModelPoolSQLiteStore({ databasePath: path, projectId: 'project-a' })
    const second = new ModelPoolSQLiteStore({ databasePath: path, projectId: 'project-a' })
    const input = {
      entryId: 'small-openai', taskId: 'task-a', inputTokens: 40, outputTokens: 0, costUsd: 0.00004,
      maxTokensPerDay: 50, maxCostUsdPerDay: 0.001,
    }
    const held = await first.reserveBudget(input)
    await first.releaseBudget(held)
    await expect(second.reserveBudget(input)).resolves.toHaveLength(2)
  })
})
