import { describe, expect, it } from 'vitest'
import { validateModelPoolConfig } from '../src/bundles/model-pool/config.js'
import { ModelPoolAttemptRunner, ModelPoolProviderAttemptError } from '../src/bundles/model-pool/attempt-runner.js'
import { ModelPoolRouter } from '../src/bundles/model-pool/router.js'
import { ModelPoolStateMachine } from '../src/bundles/model-pool/state.js'
import type { ModelPoolRoutingEnvironment } from '../src/bundles/model-pool/types.js'

function harness(options: { failover?: boolean; escalation?: boolean; maxEscalations?: number; maxWaitMs?: number; now?: () => number; wait?: (ms: number, signal?: AbortSignal) => Promise<void> } = {}) {
  const definitions = [
    { id: 'small', provider: 'openai', tier: 'small', hostName: 'api.openai.com', priority: 1 },
    { id: 'small-secondary', provider: 'openai-secondary', tier: 'small', hostName: 'api.openai.com', priority: 2 },
    { id: 'medium', provider: 'openrouter', tier: 'medium', hostName: 'openrouter.ai', priority: 3 },
    { id: 'large', provider: 'anthropic', tier: 'large', hostName: 'api.anthropic.com', priority: 4 },
  ] as const
  const config = validateModelPoolConfig({
    enabled: true,
    maxWaitMs: options.maxWaitMs ?? 5_000,
    maxFailovers: options.failover ? 2 : 0,
    maxEscalations: options.maxEscalations ?? (options.escalation ? 1 : 0),
    failover: { enabled: options.failover ?? false },
    escalation: { enabled: options.escalation ?? false },
    entries: definitions.map((item) => ({
      id: item.id, provider: item.provider, tier: item.tier, priority: item.priority,
      label: item.id, model: item.id, roles: ['executor'], capabilities: ['text'],
      enabled: true, hostAllowlist: [item.hostName], baseUrl: `https://${item.hostName}/v1`,
    })),
  })
  const clock = options.now ? { now: options.now } : { now: () => Date.now() }
  const state = new ModelPoolStateMachine({ clock })
  for (const entry of config.entries) state.register(entry.id, true)
  const router = new ModelPoolRouter(config, state)
  const environment: ModelPoolRoutingEnvironment = {
    registeredProviders: new Set(definitions.map((item) => item.provider)),
    consentedEntryIds: new Set(definitions.map((item) => item.id)),
    projectAllowedHosts: new Set(definitions.map((item) => item.hostName)),
    providerHostByEntryId: new Map(definitions.map((item) => [item.id, item.hostName])),
  }
  const runner = new ModelPoolAttemptRunner(config, router, state, {
    ...(options.now ? { now: options.now } : {}),
    ...(options.wait ? { wait: options.wait } : {}),
  })
  const input = {
    taskCategory: 'routine' as const, role: 'executor' as const, complexity: 'low' as const, contextTokens: 100,
    requiredCapabilities: ['text'] as const, risk: 'low' as const, dataSensitivity: 'public' as const,
  }
  return { config, state, router, runner, environment, input }
}

describe('model pool bounded attempt runner', () => {
  it('fails over from a transient Small-tier failure to the next deterministic entry', async () => {
    const h = harness({ failover: true })
    const attempted: string[] = []
    const result = await h.runner.execute(h.input, h.environment, async (entry) => {
      attempted.push(entry.id)
      if (entry.id === 'small') throw new ModelPoolProviderAttemptError({ kind: 'network' })
      return 'done'
    })
    expect(attempted).toEqual(['small', 'small-secondary'])
    expect(result).toMatchObject({ value: 'done', entryId: 'small-secondary', tier: 'small', failoverCount: 1, escalationCount: 0, attemptedEntryIds: ['small', 'small-secondary'] })
    expect(h.state.get('small').state).toBe('cooling')
    expect(h.state.get('medium').state).toBe('ready')
  })

  it('tries each entry at most once and respects the configured failover count', async () => {
    const h = harness({ failover: true })
    const attempted: string[] = []
    await expect(h.runner.execute(h.input, h.environment, async (entry) => {
      attempted.push(entry.id)
      throw new ModelPoolProviderAttemptError({ kind: 'timeout' })
    })).rejects.toBeInstanceOf(ModelPoolProviderAttemptError)
    expect(attempted).toEqual(['small', 'small-secondary'])
    expect(new Set(attempted).size).toBe(attempted.length)
  })

  it('escalates to the next tier only when escalation is enabled and within its limit', async () => {
    const h = harness({ escalation: true, maxEscalations: 1 })
    const attempted: string[] = []
    const result = await h.runner.execute(h.input, h.environment, async (entry) => {
      attempted.push(entry.id)
      if (entry.id === 'small') throw new ModelPoolProviderAttemptError({ kind: 'network' })
      return 'escalated'
    })
    expect(attempted).toEqual(['small', 'medium'])
    expect(result).toMatchObject({ value: 'escalated', tier: 'medium', failoverCount: 0, escalationCount: 1 })
  })

  it('enforces the escalation limit and does not exceed an explicit maximum tier', async () => {
    const h = harness({ escalation: true, maxEscalations: 1 })
    const attempted: string[] = []
    await expect(h.runner.execute(h.input, h.environment, async (entry) => {
      attempted.push(entry.id)
      throw new ModelPoolProviderAttemptError({ kind: 'network' })
    })).rejects.toBeInstanceOf(ModelPoolProviderAttemptError)
    expect(attempted).toEqual(['small', 'medium'])

    const bounded = harness({ escalation: true, maxEscalations: 2 })
    const boundedAttempts: string[] = []
    await expect(bounded.runner.execute({ ...bounded.input, maximumTier: 'small' }, bounded.environment, async (entry) => {
      boundedAttempts.push(entry.id)
      throw new ModelPoolProviderAttemptError({ kind: 'network' })
    })).rejects.toBeInstanceOf(ModelPoolProviderAttemptError)
    expect(boundedAttempts).toEqual(['small'])
  })

  it('does not override an explicit user tier choice through automatic escalation', async () => {
    const h = harness({ escalation: true })
    const attempted: string[] = []
    await expect(h.runner.execute({ ...h.input, userTierOverride: 'small' }, h.environment, async (entry) => {
      attempted.push(entry.id)
      throw new ModelPoolProviderAttemptError({ kind: 'network' })
    })).rejects.toBeInstanceOf(ModelPoolProviderAttemptError)
    expect(attempted).toEqual(['small'])
  })

  it('stops without switching on budget or invalid-request failures', async () => {
    const h = harness({ failover: true })
    const attempted: string[] = []
    await expect(h.runner.execute(h.input, h.environment, async (entry) => {
      attempted.push(entry.id)
      throw new ModelPoolProviderAttemptError({ kind: 'budget' })
    })).rejects.toBeInstanceOf(ModelPoolProviderAttemptError)
    expect(attempted).toEqual(['small'])
  })

  it('skips an entry whose attempt reports missing consent without counting a failover', async () => {
    const h = harness({ failover: true })
    const attempted: string[] = []
    const result = await h.runner.execute(h.input, h.environment, async (entry) => {
      attempted.push(entry.id)
      if (entry.id === 'small') throw new ModelPoolProviderAttemptError({ kind: 'consent' })
      return 'done'
    })
    expect(attempted).toEqual(['small', 'small-secondary'])
    expect(result.failoverCount).toBe(0)
  })

  it('does not switch providers when failover is disabled', async () => {
    const h = harness()
    const attempted: string[] = []
    await expect(h.runner.execute(h.input, h.environment, async (entry) => {
      attempted.push(entry.id)
      throw new ModelPoolProviderAttemptError({ kind: 'network' })
    })).rejects.toBeInstanceOf(ModelPoolProviderAttemptError)
    expect(attempted).toEqual(['small'])
  })

  it('waits for a cooling entry within the maximum wait and honors cancellation', async () => {
    let now = Date.parse('2026-12-29T10:00:00.000Z')
    const h = harness({ failover: true, maxWaitMs: 5_000, now: () => now, wait: async (ms) => { now += ms } })
    for (const id of ['small', 'small-secondary', 'medium', 'large']) h.state.recordFailure(id, { kind: 'rate_limit', retryAfterMs: 1_000 })
    const result = await h.runner.execute(h.input, h.environment, async (entry) => entry.id)
    expect(result).toMatchObject({ value: 'small', entryId: 'small', waitedMs: 1_000 })

    const controller = new AbortController()
    const cancelled = harness({
      maxWaitMs: 5_000,
      now: () => now,
      wait: async (_ms, signal) => {
        controller.abort()
        if (signal?.aborted) {
          const error = new Error('cancelled'); error.name = 'AbortError'
          throw error
        }
      },
    })
    for (const id of ['small', 'small-secondary', 'medium', 'large']) cancelled.state.recordFailure(id, { kind: 'rate_limit', retryAfterMs: 1_000 })
    await expect(cancelled.runner.execute(cancelled.input, cancelled.environment, async () => 'unused', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
  })
})
