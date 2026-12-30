import { describe, expect, it } from 'vitest'
import { Context } from 'cordis'
import { SessionLog } from '../src/bundles/session-log/index.js'
import { EgressPolicy } from '../src/bundles/egress/index.js'
import { LLMService } from '../src/bundles/model-adapter/index.js'
import { ModelPoolService } from '../src/bundles/model-pool/index.js'
import {
  DEFAULT_MODEL_POOL_CONFIG, ModelPoolConfigError, validateModelPoolConfig,
} from '../src/bundles/model-pool/config.js'

const entry = (overrides: Record<string, unknown> = {}) => ({
  id: 'small-openai',
  label: 'Small routine model',
  provider: 'openai',
  model: 'gpt-6-mini',
  tier: 'small',
  roles: ['summarizer', 'monitor'],
  capabilities: ['text', 'json'],
  priority: 10,
  enabled: true,
  baseUrl: 'https://api.openai.com/v1',
  hostAllowlist: ['api.openai.com'],
  ...overrides,
})

describe('model pool configuration', () => {
  it('defaults to disabled routing, failover and escalation', () => {
    const config = validateModelPoolConfig()
    expect(config).toMatchObject({
      enabled: false, defaultTier: 'medium', minimumTier: 'small', maximumTier: 'large', maxWaitMs: 60_000,
      failover: { enabled: false }, escalation: { enabled: false }, entries: [],
    })
    expect(DEFAULT_MODEL_POOL_CONFIG.enabled).toBe(false)
  })

  it('registers a disabled model-pool service without changing provider selection', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionLog, { memory: true })
    await ctx.plugin(EgressPolicy, { projectId: 'model-pool-test' })
    await ctx.plugin(LLMService, {})
    await ctx.plugin(ModelPoolService)
    expect(ctx.modelPool.status).toMatchObject({
      enabled: false, defaultTier: 'medium', configuredEntries: 0, enabledEntries: 0,
      failoverEnabled: false, escalationEnabled: false,
    })
  })

  it('routes enabled LLM calls through an explicitly consented model-pool entry', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionLog, { memory: true })
    await ctx.plugin(EgressPolicy, { projectId: 'model-pool-test', allowedHosts: ['api.example.com'] })
    await ctx.egress.grantConsent()
    await ctx.plugin(LLMService, {})
    await ctx.plugin(ModelPoolService, {
      enabled: true,
      entries: [entry({
        provider: 'pool-small-openai',
        hostAllowlist: ['api.example.com'],
        baseUrl: 'https://api.example.com/v1',
        dataClasses: ['public', 'internal'],
        bindingConsent: false,
      })],
    })
    const provider = {
      egress: { host: 'api.example.com', remote: true },
      complete: async (request: any) => ({
        provider: 'pool-small-openai', model: request.model ?? 'small-model',
        text: 'routed-small', content: [], toolCalls: [], stopReason: 'end_turn' as const,
        usage: { inputTokens: 12, outputTokens: 3 },
      }),
    }
    await ctx.modelPool.registerProvider('small-openai', provider, true)
    await expect(ctx.llm.complete({
      sessionId: 'model-pool-session',
      messages: [{ role: 'user', content: 'summarize this short note' }],
      routing: { taskCategory: 'routine', role: 'summarizer', complexity: 'low', dataSensitivity: 'public' },
    })).resolves.toMatchObject({ text: 'routed-small', provider: 'pool-small-openai' })
    expect(ctx.modelPool.status).toMatchObject({ enabled: true, registeredEntries: 1 })
    expect((await ctx.log.read('model-pool-session')).some((event) => event.type === 'model.pool.attempt')).toBe(true)
  })

  it('removes a runtime provider binding before it can be selected again', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionLog, { memory: true })
    await ctx.plugin(EgressPolicy, { projectId: 'model-pool-test', allowedHosts: ['api.example.com'] })
    await ctx.egress.grantConsent()
    await ctx.plugin(LLMService, {})
    await ctx.plugin(ModelPoolService, {
      enabled: true,
      entries: [entry({
        provider: 'pool-small-openai', hostAllowlist: ['api.example.com'], baseUrl: 'https://api.example.com/v1',
        dataClasses: ['public', 'internal'], bindingConsent: false,
      })],
    })
    const provider = {
      egress: { host: 'api.example.com', remote: true },
      complete: async () => ({ provider: 'pool-small-openai', model: 'small', text: 'ok', content: [], toolCalls: [], stopReason: 'end_turn' as const, usage: { inputTokens: 1, outputTokens: 1 } }),
    }
    await ctx.modelPool.registerProvider('small-openai', provider, true)
    expect(ctx.modelPool.unregisterProvider('small-openai')).toBe(true)
    await expect(ctx.llm.complete({
      sessionId: 'model-pool-session',
      messages: [{ role: 'user', content: 'routine' }],
      routing: { taskCategory: 'routine', role: 'summarizer', complexity: 'low', dataSensitivity: 'public' },
    })).rejects.toThrow(/no-compatible-provider|no candidate|routing failed/)
  })

  it('normalizes an explicit remote model entry without granting consent', () => {
    const config = validateModelPoolConfig({ entries: [entry()] })
    expect(config.entries[0]).toMatchObject({
      id: 'small-openai', provider: 'openai', tier: 'small', enabled: true,
      hostAllowlist: ['api.openai.com'], bindingConsent: false,
    })
    expect(config.entries[0]?.baseUrl).toBe('https://api.openai.com/v1')
    expect(config.entries[0]?.dataClasses).toEqual(['public'])
  })

  it('rejects unknown root, nested and entry fields', () => {
    expect(() => validateModelPoolConfig({ surprise: true })).toThrow(ModelPoolConfigError)
    expect(() => validateModelPoolConfig({ failover: { surprise: true } })).toThrow(ModelPoolConfigError)
    expect(() => validateModelPoolConfig({ entries: [entry({ secret: 'never' })] })).toThrow(ModelPoolConfigError)
  })

  it('rejects duplicate entry ids and unsupported roles or capabilities', () => {
    expect(() => validateModelPoolConfig({ entries: [entry(), entry()] })).toThrow(/ids must be unique/)
    expect(() => validateModelPoolConfig({ entries: [entry({ roles: ['owner'] })] })).toThrow(/roles/)
    expect(() => validateModelPoolConfig({ entries: [entry({ capabilities: [] })] })).toThrow(/capabilities/)
  })

  it('rejects static provider consent and credential values masquerading as references', () => {
    expect(() => validateModelPoolConfig({ entries: [entry({ bindingConsent: true })] })).toThrow(/authenticated setup flow/)
    expect(() => validateModelPoolConfig({ entries: [entry({ keyRef: 'sk-live-secret' })] })).toThrow(/credential-store reference/)
  })

  it('rejects local inference and private, loopback or non-HTTPS provider endpoints', () => {
    expect(() => validateModelPoolConfig({ entries: [entry({ provider: 'ollama' })] })).toThrow(/local inference/)
    expect(() => validateModelPoolConfig({ entries: [entry({ hostAllowlist: ['localhost'], baseUrl: 'https://localhost/v1' })] })).toThrow(/public hosts/)
    expect(() => validateModelPoolConfig({ entries: [entry({ hostAllowlist: ['10.0.0.4'], baseUrl: 'https://10.0.0.4/v1' })] })).toThrow(/public hosts/)
    expect(() => validateModelPoolConfig({ entries: [entry({ baseUrl: 'http://api.openai.com/v1' })] })).toThrow(/HTTPS/)
    expect(() => validateModelPoolConfig({ entries: [entry({ hostAllowlist: ['api.another.example'] })] })).toThrow(/allowlisted public HTTPS host/)
  })

  it('requires viable enabled entries for routing, failover and tier escalation', () => {
    expect(() => validateModelPoolConfig({ enabled: true })).toThrow(/at least one enabled entry/)
    expect(() => validateModelPoolConfig({ enabled: true, entries: [entry()] , failover: { enabled: true } })).toThrow(/at least two enabled entries/)
    expect(() => validateModelPoolConfig({
      enabled: true, entries: [entry({ tier: 'small' }), entry({ ...entry(), id: 'small-two' })],
      escalation: { enabled: true },
    })).toThrow(/at least two tiers/)
  })

  it('keeps the default tier inside explicit user tier bounds', () => {
    expect(() => validateModelPoolConfig({ minimumTier: 'large', maximumTier: 'small' })).toThrow(/minimumTier/)
    expect(() => validateModelPoolConfig({ defaultTier: 'large', maximumTier: 'medium' })).toThrow(/defaultTier/)
    expect(validateModelPoolConfig({ minimumTier: 'medium', defaultTier: 'medium', maximumTier: 'large' })).toMatchObject({
      minimumTier: 'medium', defaultTier: 'medium', maximumTier: 'large',
    })
  })

  it('validates per-entry token and cost budgets', () => {
    const config = validateModelPoolConfig({ entries: [entry({ maxTokensPerTask: 50_000, maxTokensPerDay: 1_000_000, maxCostUsdPerTask: 2.5, maxCostUsdPerDay: 25, inputCostUsdPerMillionTokens: 0.5, outputCostUsdPerMillionTokens: 1.5 })] })
    expect(config.entries[0]).toMatchObject({ maxTokensPerTask: 50_000, maxTokensPerDay: 1_000_000, maxCostUsdPerTask: 2.5, maxCostUsdPerDay: 25, inputCostUsdPerMillionTokens: 0.5, outputCostUsdPerMillionTokens: 1.5 })
    expect(() => validateModelPoolConfig({ entries: [entry({ maxTokensPerTask: 0 })] })).toThrow(/maxTokensPerTask/)
    expect(() => validateModelPoolConfig({ entries: [entry({ maxCostUsdPerTask: Number.NaN, inputCostUsdPerMillionTokens: 0.5, outputCostUsdPerMillionTokens: 1.5 })] })).toThrow(/maxCostUsdPerTask/)
    expect(() => validateModelPoolConfig({ entries: [entry({ maxCostUsdPerTask: 2 })] })).toThrow(/require input and output token prices/)
  })

  it('rejects inconsistent per-entry limits', () => {
    expect(() => validateModelPoolConfig({ entries: [entry({ perMinute: 100, perDay: 50 })] })).toThrow(/perMinute cannot exceed perDay/)
    expect(() => validateModelPoolConfig({ entries: [entry({ maxTokensPerTask: 20_000, maxTokensPerDay: 10_000 })] })).toThrow(/maxTokensPerTask cannot exceed maxTokensPerDay/)
    expect(() => validateModelPoolConfig({ entries: [entry({ maxCostUsdPerTask: 20, maxCostUsdPerDay: 10 })] })).toThrow(/maxCostUsdPerTask cannot exceed maxCostUsdPerDay/)
    expect(() => validateModelPoolConfig({ entries: [entry({ maxContextTokens: 2_000, maxOutputTokens: 4_000 })] })).toThrow(/maxOutputTokens cannot exceed maxContextTokens/)
  })

  it('defaults remote data access to public and permits zero pending queue slots', () => {
    expect(validateModelPoolConfig({ entries: [entry({ maxPending: 0 })] }).entries[0]?.maxPending).toBe(0)
    expect(() => validateModelPoolConfig({ entries: [entry({ dataClasses: ['restricted'] })] })).toThrow(/dataClasses/)
  })

  it('rejects out-of-range rate and wait limits', () => {
    expect(() => validateModelPoolConfig({ entries: [entry({ perMinute: 0 })] })).toThrow(/perMinute/)
    expect(() => validateModelPoolConfig({ maxWaitMs: 60_001 })).toThrow(/maxWaitMs/)
  })
})
