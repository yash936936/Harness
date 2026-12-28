/** Deterministic, consent-aware model selection. It never performs provider I/O. */
import {
  MODEL_POOL_CAPABILITIES,
  MODEL_POOL_ROLES,
  MODEL_POOL_TASK_CATEGORIES,
  MODEL_POOL_TIERS,
  type ModelPoolCapability,
  type ModelPoolConfig,
  type ModelPoolRole,
  type ModelPoolRoutingEnvironment,
  type ModelPoolTaskCategory,
  type ModelPoolTier,
  type ModelRouteDecision,
  type ModelRoutingInput,
} from './types.js'
import { ModelPoolStateMachine } from './state.js'

function rank(tier: ModelPoolTier): number {
  return MODEL_POOL_TIERS.indexOf(tier)
}

function maximum(a: ModelPoolTier, b: ModelPoolTier): ModelPoolTier {
  return rank(a) >= rank(b) ? a : b
}

function minimum(a: ModelPoolTier, b: ModelPoolTier): ModelPoolTier {
  return rank(a) <= rank(b) ? a : b
}

function requiredTier(input: ModelRoutingInput, defaultTier: ModelPoolTier): ModelPoolTier {
  if (input.taskCategory === 'architecture' || input.taskCategory === 'security-review') return 'large'
  if (input.taskCategory === 'debugging') return input.complexity === 'low' ? 'medium' : 'large'
  if (input.taskCategory === 'research') return input.complexity === 'high' ? 'large' : 'medium'
  if (input.complexity === 'high') return 'large'
  if (input.complexity === 'medium') return 'medium'
  if (input.taskCategory === 'development') return 'small'
  if (input.taskCategory === 'routine' || input.taskCategory === 'summarization' || input.taskCategory === 'monitoring') return 'small'
  return defaultTier
}

function validInput(input: ModelRoutingInput): void {
  if (!input || typeof input !== 'object' ||
      !MODEL_POOL_TASK_CATEGORIES.includes(input.taskCategory) ||
      !MODEL_POOL_ROLES.includes(input.role) ||
      !['low', 'medium', 'high'].includes(input.complexity) ||
      !Number.isSafeInteger(input.contextTokens) || input.contextTokens < 0 ||
      !Array.isArray(input.requiredCapabilities) || input.requiredCapabilities.some((item) => !MODEL_POOL_CAPABILITIES.includes(item)) ||
      !['low', 'medium', 'high', 'critical'].includes(input.risk) ||
      !['public', 'internal', 'confidential', 'restricted'].includes(input.dataSensitivity)) {
    throw new TypeError('modelPool: routing input is invalid')
  }
  if (input.budgetRemainingTokens !== undefined && (!Number.isSafeInteger(input.budgetRemainingTokens) || input.budgetRemainingTokens < 0)) {
    throw new RangeError('modelPool: budgetRemainingTokens is invalid')
  }
  if (input.maxLatencyMs !== undefined && (!Number.isFinite(input.maxLatencyMs) || input.maxLatencyMs < 0)) {
    throw new RangeError('modelPool: maxLatencyMs is invalid')
  }
}

export class ModelPoolRouter {
  constructor(private readonly config: ModelPoolConfig, private readonly state: ModelPoolStateMachine) {}

  route(input: ModelRoutingInput, environment: ModelPoolRoutingEnvironment): ModelRouteDecision {
    validInput(input)
    const base = {
      policyVersion: this.config.policyVersion,
      candidates: [] as readonly string[],
    }
    const blocked = (reason: string, tier = this.config.defaultTier): ModelRouteDecision =>
      Object.freeze({ ...base, status: 'blocked', tier, reason })
    if (!this.config.enabled) return blocked('model-pool-disabled')
    if (input.risk === 'critical') return blocked('human-review-required', 'large')
    if (input.dataSensitivity === 'restricted') return blocked('restricted-data-not-eligible')

    const minTier = maximum(this.config.minimumTier, input.minimumTier ?? this.config.minimumTier)
    const maxTier = minimum(this.config.maximumTier, input.maximumTier ?? this.config.maximumTier)
    if (rank(minTier) > rank(maxTier)) return blocked('tier-bounds-conflict')
    const policyMinimum = input.risk === 'high' ? 'medium' : 'small'
    const required = maximum(requiredTier(input, this.config.defaultTier), policyMinimum)
    const desired = input.userTierOverride ?? required
    if (rank(desired) < rank(policyMinimum)) return blocked('tier-override-below-policy-minimum', desired)
    if (rank(desired) < rank(minTier) || rank(desired) > rank(maxTier)) return blocked('requested-tier-outside-user-bounds', desired)
    if (rank(required) > rank(maxTier)) return blocked('maximum-tier-insufficient', required)

    const eligible: Array<{ id: string; tier: ModelPoolTier; priority: number; latency: number; state: string }> = []
    let missingConsent = false
    let missingHostConsent = false
    let missingProvider = false
    let capabilityMismatch = false
    let contextMismatch = false
    let budgetMismatch = false
    let latencyMismatch = false

    for (const entry of this.config.entries) {
      if (environment.excludedEntryIds?.has(entry.id)) continue
      if (!entry.enabled || rank(entry.tier) < rank(desired) || rank(entry.tier) > rank(maxTier)) continue
      if (!entry.roles.includes(input.role as ModelPoolRole)) continue
      if (!input.requiredCapabilities.every((capability) => entry.capabilities.includes(capability as ModelPoolCapability))) {
        capabilityMismatch = true
        continue
      }
      if (!entry.dataClasses.includes(input.dataSensitivity as 'public' | 'internal' | 'confidential')) continue
      if (entry.maxContextTokens !== undefined && input.contextTokens > entry.maxContextTokens) {
        contextMismatch = true
        continue
      }
      const estimatedTokens = input.contextTokens + (entry.maxOutputTokens ?? 0)
      if ((entry.maxTokensPerTask !== undefined && estimatedTokens > entry.maxTokensPerTask) ||
          (input.budgetRemainingTokens !== undefined && input.budgetRemainingTokens < estimatedTokens)) {
        budgetMismatch = true
        continue
      }
      if (!environment.registeredProviders.has(entry.provider)) {
        missingProvider = true
        continue
      }
      if (!environment.consentedEntryIds.has(entry.id)) {
        missingConsent = true
        continue
      }
      const host = environment.providerHostByEntryId.get(entry.id) ?? (entry.baseUrl ? new URL(entry.baseUrl).hostname : '')
      if (!host || !entry.hostAllowlist.includes(host.toLowerCase()) || !environment.projectAllowedHosts.has(host.toLowerCase())) {
        missingHostConsent = true
        continue
      }
      const health = this.state.get(entry.id)
      if (input.maxLatencyMs !== undefined && health.averageLatencyMs !== undefined && health.averageLatencyMs > input.maxLatencyMs) {
        latencyMismatch = true
        continue
      }
      if (health.state === 'ready') {
        eligible.push({ id: entry.id, tier: entry.tier, priority: entry.priority, latency: health.averageLatencyMs ?? Number.MAX_SAFE_INTEGER, state: health.state })
      } else if (health.state === 'cooling' || health.state === 'exhausted') {
        eligible.push({ id: entry.id, tier: entry.tier, priority: entry.priority, latency: health.averageLatencyMs ?? Number.MAX_SAFE_INTEGER, state: health.state })
      }
    }

    eligible.sort((a, b) => rank(a.tier) - rank(b.tier) || a.priority - b.priority || a.latency - b.latency || a.id.localeCompare(b.id))
    const ready = eligible.find((entry) => entry.state === 'ready')
    const candidateIds = Object.freeze(eligible.map((entry) => entry.id))
    if (ready) return Object.freeze({ ...base, status: 'selected', tier: ready.tier, entryId: ready.id, reason: 'deterministic-policy-match', candidates: candidateIds })

    const retryAt = this.state.canWait(candidateIds, this.config.maxWaitMs)
    if (retryAt !== undefined) {
      return Object.freeze({ ...base, status: 'wait', tier: desired, reason: 'eligible-providers-cooling', candidates: candidateIds, retryAt: new Date(retryAt).toISOString() })
    }
    const reason = missingConsent ? 'provider-binding-consent-required'
      : missingHostConsent ? 'project-host-consent-required'
      : missingProvider ? 'provider-not-registered'
      : contextMismatch ? 'context-window-insufficient'
      : budgetMismatch ? 'task-budget-insufficient'
      : latencyMismatch ? 'latency-bound-unsatisfied'
      : capabilityMismatch ? 'required-capability-unavailable'
      : eligible.length ? 'providers-unavailable'
      : 'no-compatible-provider'
    return Object.freeze({ ...base, status: 'no-candidate', tier: desired, reason, candidates: candidateIds })
  }
}
