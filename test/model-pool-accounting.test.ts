import { afterEach, describe, expect, it } from 'vitest'
import { validateModelPoolConfig } from '../src/bundles/model-pool/config.js'
import { ModelPoolAccounting, ModelPoolAuditError } from '../src/bundles/model-pool/accounting.js'
import { ModelPoolProviderAttemptError } from '../src/bundles/model-pool/attempt-runner.js'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ModelPoolSQLiteStore } from '../src/bundles/model-pool/persistence.js'

function makeEntry(overrides: Record<string, unknown> = {}) {
  return validateModelPoolConfig({
    enabled: true,
    entries: [{
      id: 'small', label: 'Small', provider: 'openai', model: 'small-model', tier: 'small',
      roles: ['executor'], capabilities: ['text'], enabled: true,
      hostAllowlist: ['api.openai.com'], baseUrl: 'https://api.openai.com/v1',
      inputCostUsdPerMillionTokens: 1, outputCostUsdPerMillionTokens: 2,
      maxTokensPerTask: 1_000, maxTokensPerDay: 10_000,
      maxCostUsdPerTask: 0.01, maxCostUsdPerDay: 1,
      ...overrides,
    }],
  }).entries[0]!
}

function context(overrides: Record<string, unknown> = {}) {
  return {
    requestId: 'request-1', taskId: 'task-1', sessionId: 'session-1',
    estimatedInputTokens: 100, estimatedOutputTokens: 100, ...overrides,
  }
}

const tempDirs: string[] = []
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('model pool accounting', () => {
  it('reserves and settles actual token and USD usage and appends an attempt record', async () => {
    const attempts: unknown[] = []
    const accounting = new ModelPoolAccounting({ onAttempt: (attempt) => { attempts.push(attempt) } })
    const result = await accounting.run(makeEntry(), 'executor', context(), async () => 'ok', undefined, () => ({
      inputTokens: 80, outputTokens: 40,
    }))
    expect(result).toBe('ok')
    expect(attempts[0]).toMatchObject({
      requestId: 'request-1', taskId: 'task-1', sessionId: 'session-1', entryId: 'small',
      tier: 'small', role: 'executor', outcome: 'success', inputTokens: 80, outputTokens: 40,
      costUsd: 0.00016,
    })
  })

  it('blocks before provider dispatch when the task token or cost reservation exceeds its budget', async () => {
    const attempts: any[] = []
    const accounting = new ModelPoolAccounting({ onAttempt: (attempt) => { attempts.push(attempt) } })
    let called = false
    await expect(accounting.run(makeEntry({ maxTokensPerTask: 150 }), 'executor', context(), async () => {
      called = true
      return 'never'
    })).rejects.toMatchObject({ failure: { kind: 'budget' } })
    expect(called).toBe(false)
    expect(attempts[0]).toMatchObject({ outcome: 'blocked', reason: 'budget' })

    await expect(accounting.run(makeEntry({ maxCostUsdPerTask: 0.0001 }), 'executor', context(), async () => {
      called = true
      return 'never'
    })).rejects.toMatchObject({ failure: { kind: 'budget' } })
    expect(called).toBe(false)
  })

  it('charges input tokens for a failed dispatched request and releases task budgets when finished', async () => {
    const accounting = new ModelPoolAccounting({ onAttempt: () => undefined })
    const entry = makeEntry({ maxTokensPerTask: 150 })
    await expect(accounting.run(entry, 'executor', context({ estimatedOutputTokens: 0 }), async () => {
      throw new ModelPoolProviderAttemptError({ kind: 'network' })
    })).rejects.toBeInstanceOf(ModelPoolProviderAttemptError)
    await expect(accounting.run(entry, 'executor', context({ requestId: 'request-2', estimatedInputTokens: 60, estimatedOutputTokens: 0 }), async () => 'ok'))
      .rejects.toMatchObject({ failure: { kind: 'budget' } })
    await accounting.clearTask('task-1')
    await expect(accounting.run(entry, 'executor', context({ requestId: 'request-3', estimatedInputTokens: 60, estimatedOutputTokens: 0 }), async () => 'ok')).resolves.toBe('ok')
  })

  it('enforces per-entry daily request ceilings before a second provider call', async () => {
    const attempts: any[] = []
    const accounting = new ModelPoolAccounting({ onAttempt: (attempt) => { attempts.push(attempt) } })
    const entry = makeEntry({ perDay: 1 })
    let calls = 0
    await accounting.run(entry, 'executor', context(), async () => ++calls)
    await expect(accounting.run(entry, 'executor', context({ requestId: 'request-2' }), async () => ++calls))
      .rejects.toMatchObject({ failure: { kind: 'quota' } })
    expect(calls).toBe(1)
    expect(attempts[1]).toMatchObject({ outcome: 'blocked', reason: 'quota' })
  })

  it('applies per-entry sliding-window limits with an injected clock', async () => {
    let now = Date.parse('2026-12-29T10:00:00.000Z')
    const accounting = new ModelPoolAccounting({
      now: () => now,
      sleep: async (ms) => { now += ms },
      onAttempt: () => undefined,
    })
    const entry = makeEntry({ perMinute: 1 })
    await accounting.run(entry, 'executor', context(), async () => 'first')
    const result = await accounting.run(entry, 'executor', context({ requestId: 'request-2' }), async () => 'second')
    expect(result).toBe('second')
    expect(now).toBeGreaterThanOrEqual(Date.parse('2026-12-29T10:01:00.000Z'))
  })

  it('fails closed when the required audit append fails', async () => {
    const accounting = new ModelPoolAccounting({ onAttempt: async () => { throw new Error('disk full') } })
    await expect(accounting.run(makeEntry(), 'executor', context(), async () => 'provider returned'))
      .rejects.toBeInstanceOf(ModelPoolAuditError)
  })

  it('uses shared SQLite reservations when project persistence is configured', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-model-pool-accounting-'))
    tempDirs.push(dir)
    const path = join(dir, 'project.sqlite')
    const persistence = new ModelPoolSQLiteStore({ databasePath: path, projectId: 'project-a' })
    const accounting = new ModelPoolAccounting({ persistence, onAttempt: () => undefined })
    const entry = makeEntry({ maxTokensPerTask: 100, maxTokensPerDay: 100, maxCostUsdPerTask: 0.001, maxCostUsdPerDay: 0.001 })
    await accounting.run(entry, 'executor', context({ estimatedInputTokens: 30, estimatedOutputTokens: 20 }), async () => 'ok', undefined, () => ({
      inputTokens: 30, outputTokens: 20,
    }))
    const second = new ModelPoolAccounting({
      persistence: new ModelPoolSQLiteStore({ databasePath: path, projectId: 'project-a' }),
      onAttempt: () => undefined,
    })
    await expect(second.run(entry, 'executor', context({ requestId: 'request-2', taskId: 'task-2', estimatedInputTokens: 60, estimatedOutputTokens: 50 }), async () => 'never'))
      .rejects.toMatchObject({ failure: { kind: 'budget' } })
  })

  it('requires task IDs when per-task budgets are configured', async () => {
    const accounting = new ModelPoolAccounting({ onAttempt: () => undefined })
    await expect(accounting.run(makeEntry(), 'executor', context({ taskId: undefined }), async () => 'never'))
      .rejects.toMatchObject({ failure: { kind: 'budget' } })
  })
})
