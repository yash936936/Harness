import { describe, expect, it } from 'vitest'
import { validateModelPoolConfig } from '../src/bundles/model-pool/config.js'
import { ModelPoolRouter } from '../src/bundles/model-pool/router.js'
import { ModelPoolStateMachine } from '../src/bundles/model-pool/state.js'
import type { ModelPoolRoutingEnvironment, ModelPoolTaskCategory, ModelPoolTier, ModelRoutingInput } from '../src/bundles/model-pool/types.js'

const definitions = [
  { id: 'small', provider: 'openai', model: 'small-model', tier: 'small' as ModelPoolTier, host: 'api.openai.com', priority: 10, roles: ['executor', 'summarizer', 'monitor'] },
  { id: 'medium', provider: 'openrouter', model: 'medium-model', tier: 'medium' as ModelPoolTier, host: 'openrouter.ai', priority: 20, roles: ['executor', 'coder', 'researcher'] },
  { id: 'large', provider: 'anthropic', model: 'large-model', tier: 'large' as ModelPoolTier, host: 'api.anthropic.com', priority: 30, roles: ['executor', 'planner', 'reviewer', 'researcher'] },
]

function makeRouter(options: {
  enabled?: boolean
  dataClasses?: readonly string[]
  allowedHosts?: readonly string[]
  consented?: readonly string[]
  registered?: readonly string[]
  cool?: readonly string[]
  maxWaitMs?: number
  entryOverrides?: Record<string, Record<string, unknown>>
} = {}) {
  const entries = definitions.map((definition) => ({
    id: definition.id,
    label: definition.id,
    provider: definition.provider,
    model: definition.model,
    tier: definition.tier,
    roles: definition.roles,
    capabilities: ['text', 'tool-calling'],
    maxContextTokens: 8_192,
    maxOutputTokens: 1_024,
    maxTokensPerTask: 20_000,
    dataClasses: options.dataClasses ?? ['public'],
    priority: definition.priority,
    enabled: true,
    hostAllowlist: [definition.host],
    baseUrl: `https://${definition.host}/v1`,
    ...options.entryOverrides?.[definition.id],
  }))
  const config = validateModelPoolConfig({
    enabled: options.enabled ?? true,
    defaultTier: 'medium',
    maxWaitMs: options.maxWaitMs ?? 60_000,
    entries,
  })
  const state = new ModelPoolStateMachine()
  for (const entry of config.entries) {
    state.register(entry.id, true)
    if (options.cool?.includes(entry.id)) state.recordFailure(entry.id, { kind: 'rate_limit', retryAfterMs: 30_000 })
  }
  const router = new ModelPoolRouter(config, state)
  const environment: ModelPoolRoutingEnvironment = {
    registeredProviders: new Set(options.registered ?? definitions.map((item) => item.provider)),
    consentedEntryIds: new Set(options.consented ?? definitions.map((item) => item.id)),
    projectAllowedHosts: new Set(options.allowedHosts ?? definitions.map((item) => item.host)),
    providerHostByEntryId: new Map(definitions.map((item) => [item.id, item.host])),
  }
  return { router, state, environment }
}

function input(taskCategory: ModelPoolTaskCategory, overrides: Partial<ModelRoutingInput> = {}): ModelRoutingInput {
  return {
    taskCategory, role: 'executor' as const, complexity: 'low' as const, contextTokens: 1_000,
    requiredCapabilities: ['text'], risk: 'low', dataSensitivity: 'public',
    ...overrides,
  }
}

describe('model pool deterministic routing', () => {
  it('routes low-risk routine work to the Small tier first', () => {
    const { router, environment } = makeRouter()
    expect(router.route(input('routine'), environment)).toMatchObject({
      status: 'selected', tier: 'small', entryId: 'small', reason: 'deterministic-policy-match',
    })
  })

  it('routes architecture and security review to Large', () => {
    const { router, environment } = makeRouter()
    expect(router.route(input('architecture'), environment)).toMatchObject({ status: 'selected', tier: 'large', entryId: 'large' })
    expect(router.route(input('security-review'), environment)).toMatchObject({ status: 'selected', tier: 'large', entryId: 'large' })
  })

  it('raises high-risk work to at least Medium and blocks critical risk for human review', () => {
    const { router, environment } = makeRouter()
    expect(router.route(input('routine', { risk: 'high' }), environment)).toMatchObject({ status: 'selected', tier: 'medium' })
    expect(router.route(input('routine', { risk: 'critical' }), environment)).toMatchObject({ status: 'blocked', reason: 'human-review-required' })
  })

  it('never downgrades a high-complexity task below its required tier', () => {
    const { router, environment } = makeRouter({ entryOverrides: { large: { enabled: false } } })
    expect(router.route(input('debugging', { complexity: 'high', maximumTier: 'medium' }), environment)).toMatchObject({
      status: 'blocked', reason: 'maximum-tier-insufficient',
    })
  })

  it('honors explicit user tier choices within policy and configured bounds', () => {
    const { router, environment } = makeRouter()
    expect(router.route(input('routine', { userTierOverride: 'large' }), environment)).toMatchObject({ status: 'selected', tier: 'large' })
    expect(router.route(input('routine', { userTierOverride: 'small', risk: 'high' }), environment)).toMatchObject({
      status: 'blocked', reason: 'tier-override-below-policy-minimum',
    })
    expect(router.route(input('routine', { userTierOverride: 'large', maximumTier: 'medium' }), environment)).toMatchObject({
      status: 'blocked', reason: 'requested-tier-outside-user-bounds',
    })
  })

  it('blocks restricted data and only uses entries approved for the requested data class', () => {
    const { router, environment } = makeRouter({ dataClasses: ['public', 'internal'] })
    expect(router.route(input('routine', { dataSensitivity: 'restricted' }), environment)).toMatchObject({
      status: 'blocked', reason: 'restricted-data-not-eligible',
    })
    expect(router.route(input('routine', { dataSensitivity: 'internal' }), environment)).toMatchObject({ status: 'selected', tier: 'small' })
  })

  it('requires registered providers, per-entry binding consent and project host consent', () => {
    const noBinding = makeRouter({ consented: [] })
    expect(noBinding.router.route(input('routine'), noBinding.environment)).toMatchObject({ status: 'no-candidate', reason: 'provider-binding-consent-required' })
    const noProjectHost = makeRouter({ allowedHosts: [] })
    expect(noProjectHost.router.route(input('routine'), noProjectHost.environment)).toMatchObject({ status: 'no-candidate', reason: 'project-host-consent-required' })
    const noProvider = makeRouter({ registered: [] })
    expect(noProvider.router.route(input('routine'), noProvider.environment)).toMatchObject({ status: 'no-candidate', reason: 'provider-not-registered' })
  })

  it('filters by role, capabilities, context, token budget and latency', () => {
    const { router, environment } = makeRouter()
    expect(router.route(input('routine', { role: 'reviewer' }), environment)).toMatchObject({ status: 'selected', tier: 'large' })
    expect(router.route(input('routine', { requiredCapabilities: ['vision'] }), environment)).toMatchObject({ status: 'no-candidate', reason: 'required-capability-unavailable' })
    expect(router.route(input('routine', { contextTokens: 10_000_000 }), environment)).toMatchObject({ status: 'no-candidate', reason: 'context-window-insufficient' })
    expect(router.route(input('routine', { budgetRemainingTokens: 1 }), environment)).toMatchObject({ status: 'no-candidate', reason: 'task-budget-insufficient' })
    const latency = makeRouter({ entryOverrides: { small: { maxContextTokens: 10_000 } } })
    latency.state.recordSuccess('small', 2_000)
    expect(latency.router.route(input('routine', { maxLatencyMs: 100 }), latency.environment)).toMatchObject({ status: 'selected', tier: 'medium' })
  })

  it('waits only for cooling entries that recover within maxWaitMs', () => {
    const soon = makeRouter({ cool: ['small', 'medium', 'large'], maxWaitMs: 60_000 })
    expect(soon.router.route(input('routine'), soon.environment)).toMatchObject({ status: 'wait', reason: 'eligible-providers-cooling', retryAt: expect.any(String) })
    const later = makeRouter({ cool: ['small', 'medium', 'large'], maxWaitMs: 5_000 })
    expect(later.router.route(input('routine'), later.environment)).toMatchObject({ status: 'no-candidate', reason: 'providers-unavailable' })
  })

  it('keeps disabled routing inert', () => {
    const { router, environment } = makeRouter({ enabled: false })
    expect(router.route(input('routine'), environment)).toMatchObject({ status: 'blocked', reason: 'model-pool-disabled' })
  })
})
