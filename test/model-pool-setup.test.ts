import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from 'cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionLog } from '../src/bundles/session-log/index.js'
import { EgressPolicy } from '../src/bundles/egress/index.js'
import { LLMService } from '../src/bundles/model-adapter/index.js'
import { ModelPoolService } from '../src/bundles/model-pool/index.js'
import { ModelPoolSQLiteStore } from '../src/bundles/model-pool/persistence.js'
import { ModelPoolProviderSetupService, migrateLegacyProviderSetup } from '../src/server/model-pool-setup.js'
import { providerSetupStorageKey } from '../src/server/provider-setup.js'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('multi-provider model-pool setup', () => {
  it('migrates the legacy single-provider secret into a key reference and SQLite metadata', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-model-pool-legacy-'))
    dirs.push(dir)
    const databasePath = join(dir, 'project.sqlite')
    const projectId = 'pool-setup-test'
    const values = new Map<string, string>([[providerSetupStorageKey(projectId), JSON.stringify({
      version: 1, provider: 'openai', baseUrl: 'https://api.openai.com/v1', host: 'api.openai.com',
      model: 'gpt-6-mini', apiKey: 'legacy-secret-value', bindingConsent: true,
      lastTestedAt: '2026-12-29T10:00:00.000Z', lastTestLatencyMs: 8,
    })]])
    const credentials = {
      get: async (key: string) => values.get(key),
      set: async (key: string, value: string) => { values.set(key,value) },
      delete: async (key: string) => { values.delete(key) },
    }
    const persistence = new ModelPoolSQLiteStore({ databasePath, projectId })
    const migrated = await migrateLegacyProviderSetup(credentials, persistence, projectId)
    expect(migrated).toHaveLength(1)
    expect(migrated[0]).toMatchObject({
      id: 'legacy-openai', provider: 'pool-legacy-openai', providerKind: 'openai',
      tier: 'medium', bindingConsent: true, hostConsented: true,
    })
    expect(values.has(providerSetupStorageKey(projectId))).toBe(false)
    expect(await credentials.get(migrated[0]!.keyRef)).toBe('legacy-secret-value')
    expect(JSON.stringify(await persistence.listProviderEntries())).not.toContain('legacy-secret-value')
    await expect(migrateLegacyProviderSetup(credentials, persistence, projectId)).resolves.toHaveLength(1)
  })

  it('tests, stores and registers a provider with separate binding and host consent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-model-pool-setup-'))
    dirs.push(dir)
    const databasePath = join(dir, 'project.sqlite')
    const ctx = new Context()
    await ctx.plugin(SessionLog, { memory: true })
    await ctx.plugin(EgressPolicy, { projectId: 'pool-setup-test' })
    await ctx.plugin(LLMService, {})
    await ctx.plugin(ModelPoolService, {
      enabled: false,
      persistence: { databasePath, projectId: 'pool-setup-test' },
      entries: [],
    })
    const values = new Map<string, string>()
    const audit: unknown[] = []
    const persistence = new ModelPoolSQLiteStore({ databasePath, projectId: 'pool-setup-test' })
    const setup = new ModelPoolProviderSetupService({
      projectId: 'pool-setup-test',
      credentials: {
        get: async (key) => values.get(key),
        set: async (key, value) => { values.set(key, value) },
        delete: async (key) => { values.delete(key) },
      },
      persistence,
      modelPool: ctx.modelPool,
      egress: ctx.egress,
      audit: { append: async (event) => { audit.push(event) } },
      createProvider: (config) => ({
        egress: { host: 'api.openai.com', remote: true },
        complete: async (request) => ({
          provider: config.name, model: request.model ?? config.model, text: 'small-tier-result',
          content: [], toolCalls: [], stopReason: 'end_turn' as const,
          usage: { inputTokens: 15, outputTokens: 4 },
        }),
      }),
      testConnection: async () => ({ ok: true, latencyMs: 8 }),
    })

    const tested = await setup.test({
      id: 'small-openai', label: 'Routine summarizer', provider: 'openai',
      model: 'gpt-6-mini', apiKey: 'test-secret-value', tier: 'small',
      roles: ['summarizer'], capabilities: ['text'], dataClasses: ['public','internal'],
      priority: 10, acknowledgeRemote: true,
    })
    expect(tested).toMatchObject({ ok: true, host: 'api.openai.com', tier: 'small' })
    const saved = await setup.save({
      testId: tested.testId, bindingConsent: true, projectHostConsent: true, projectConsent: true,
    })
    expect(saved).toMatchObject({ saved: true, registered: true, entryId: 'small-openai' })
    expect(await ctx.egress.hasConsent()).toBe(true)
    expect(ctx.egress.isAllowedHost('api.openai.com')).toBe(true)

    const stored = await persistence.listProviderEntries()
    expect(stored).toHaveLength(1)
    expect(JSON.stringify(stored[0])).not.toContain('test-secret-value')
    expect(await values.get(stored[0]!.keyRef)).toBe('test-secret-value')

    await setup.updateEntry('small-openai', { enabled: true })
    await setup.updateSettings({
      enabled: true, policyVersion: 1, defaultTier: 'medium', minimumTier: 'small', maximumTier: 'large',
      maxFailovers: 1, maxEscalations: 1, maxWaitMs: 60_000, failoverEnabled: false, escalationEnabled: false,
    })
    await expect(ctx.llm.complete({
      sessionId: 'pool-setup-session',
      messages: [{ role: 'user', content: 'summarize this note' }],
      routing: { taskCategory: 'routine', role: 'summarizer', complexity: 'low', dataSensitivity: 'public' },
    })).resolves.toMatchObject({ text: 'small-tier-result', model: 'gpt-6-mini' })
    expect(ctx.modelPool.status).toMatchObject({ activeEntryId: 'small-openai', totalFailovers: 0, totalEscalations: 0, paused: false, lastAttempt: { tier: 'small', role: 'summarizer', outcome: 'success', selectionReason: expect.any(String) } })
    expect(ctx.modelPool.status.lastSwitchAt).toBeUndefined()
    expect(ctx.modelPool.status.lastAttemptAt).toBeDefined()
    expect((await setup.list()).entries[0]?.health).toMatchObject({ state: 'ready', lastSuccessAt: expect.any(String) })

    await setup.revokeBindingConsent('small-openai')
    expect(ctx.modelPool.isProviderRegistered('small-openai')).toBe(false)
    await expect(ctx.llm.complete({
      sessionId: 'pool-setup-session',
      messages: [{ role: 'user', content: 'summarize this note' }],
      routing: { taskCategory: 'routine', role: 'summarizer', complexity: 'low', dataSensitivity: 'public' },
    })).rejects.toThrow(/provider-not-registered|routing failed/)
    const listed = await setup.list()
    expect(listed.entries[0]).toMatchObject({ bindingConsent: false, registered: false })
    await setup.grantBindingConsent('small-openai')
    expect(ctx.modelPool.isProviderRegistered('small-openai')).toBe(true)
    await setup.revokeHostConsent('api.openai.com')
    expect(ctx.modelPool.isProviderRegistered('small-openai')).toBe(false)
    expect((await setup.list()).entries[0]).toMatchObject({ hostConsented: false })
    await setup.grantHostConsent('api.openai.com')
    expect(ctx.modelPool.isProviderRegistered('small-openai')).toBe(true)
    expect((await setup.list()).entries[0]).toMatchObject({ hostConsented: true, bindingConsent: true, registered: true })
    expect(audit.length).toBeGreaterThanOrEqual(6)
  })

  it('supports multiple entries using the same host without removing shared host consent', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-model-pool-setup-'))
    dirs.push(dir)
    const databasePath = join(dir, 'project.sqlite')
    const ctx = new Context()
    await ctx.plugin(SessionLog, { memory: true })
    await ctx.plugin(EgressPolicy, { projectId: 'pool-setup-test' })
    await ctx.plugin(LLMService, {})
    await ctx.plugin(ModelPoolService, { enabled: false, persistence: { databasePath, projectId: 'pool-setup-test' }, entries: [] })
    const values = new Map<string, string>()
    const setup = new ModelPoolProviderSetupService({
      projectId: 'pool-setup-test', credentials: {
        get: async (key) => values.get(key), set: async (key, value) => { values.set(key,value) }, delete: async (key) => { values.delete(key) },
      },
      persistence: new ModelPoolSQLiteStore({ databasePath, projectId: 'pool-setup-test' }),
      modelPool: ctx.modelPool, egress: ctx.egress,
      createProvider: (config) => ({ egress: { host: 'api.openai.com', remote: true }, complete: async () => ({
        provider: config.name, model: config.model, text: 'ok', content: [], toolCalls: [], stopReason: 'end_turn' as const,
        usage: { inputTokens: 1, outputTokens: 1 },
      }) }),
      testConnection: async () => ({ ok: true }),
    })
    for (const id of ['small-model','medium-model']) {
      const tested = await setup.test({
        id, provider: 'openai', model: id, apiKey: `secret-${id}`, tier: id.startsWith('small') ? 'small' : 'medium',
        roles: ['executor'], capabilities: ['text'], dataClasses: ['public'], acknowledgeRemote: true,
      })
      await setup.save({ testId: tested.testId, bindingConsent: true, projectHostConsent: true, projectConsent: true })
    }
    await setup.deleteEntry('small-model')
    expect(ctx.egress.isAllowedHost('api.openai.com')).toBe(true)
    expect((await setup.list()).entries).toHaveLength(1)
  })
})
