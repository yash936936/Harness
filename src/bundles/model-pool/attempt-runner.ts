/** Executes model inference attempts with bounded, provider-aware failover. */
import { MODEL_POOL_TIERS } from './types.js'
import type {
  ModelPoolConfig, ModelPoolEntryConfig, ModelPoolFailure, ModelPoolRoutingEnvironment, ModelRoutingInput, ModelPoolTier, ModelRouteDecision,
} from './types.js'
import { ModelPoolRouter } from './router.js'
import { ModelPoolStateMachine } from './state.js'

export class ModelPoolProviderAttemptError extends Error {
  override name = 'ModelPoolProviderAttemptError'
  constructor(readonly failure: ModelPoolFailure, message = `modelPool provider attempt failed: ${failure.kind}`, options?: ErrorOptions) {
    super(message, options)
  }
}

export class ModelPoolRoutingError extends Error {
  override name = 'ModelPoolRoutingError'
  constructor(readonly decision: ModelRouteDecision) {
    super(`modelPool routing failed: ${decision.reason}`)
  }
}

export interface ModelPoolAttemptRunResult<T> {
  readonly value: T
  readonly entryId: string
  readonly tier: ModelPoolEntryConfig['tier']
  readonly failoverCount: number
  readonly escalationCount: number
  readonly attemptedEntryIds: readonly string[]
  readonly waitedMs: number
  readonly latencyMs: number
}

export interface ModelPoolAttemptRunnerOptions {
  readonly now?: () => number
  readonly wait?: (ms: number, signal?: AbortSignal) => Promise<void>
  readonly onHealthChange?: (entryId: string, health: ReturnType<ModelPoolStateMachine['get']>) => void | Promise<void>
}

function abortError(): Error {
  const error = new Error('modelPool request was cancelled')
  error.name = 'AbortError'
  return error
}

function abortableWait(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError())
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      reject(abortError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export class ModelPoolAttemptRunner {
  private readonly now: () => number
  private readonly wait: (ms: number, signal?: AbortSignal) => Promise<void>

  constructor(
    private readonly config: ModelPoolConfig,
    private readonly router: ModelPoolRouter,
    private readonly state: ModelPoolStateMachine,
    private readonly options: ModelPoolAttemptRunnerOptions = {},
  ) {
    this.now = options.now ?? (() => Date.now())
    this.wait = options.wait ?? abortableWait
  }

  async execute<T>(
    input: ModelRoutingInput,
    environment: ModelPoolRoutingEnvironment,
    attempt: (entry: ModelPoolEntryConfig, decision: ModelRouteDecision, signal?: AbortSignal) => Promise<T>,
    options: { signal?: AbortSignal } = {},
  ): Promise<ModelPoolAttemptRunResult<T>> {
    const attempted = new Set<string>()
    const maximumTier = input.maximumTier ?? this.config.maximumTier
    let currentInput = input
    let failoverCount = 0
    let escalationCount = 0
    let waitedMs = 0
    let waitStartedAt: number | undefined
    let lastSelectedTier: ModelPoolTier | undefined
    let lastProviderError: unknown

    const nextTier = (tier: ModelPoolTier): ModelPoolTier | undefined => {
      const index = MODEL_POOL_TIERS.indexOf(tier)
      const next = MODEL_POOL_TIERS[index + 1]
      return next && MODEL_POOL_TIERS.indexOf(next) <= MODEL_POOL_TIERS.indexOf(maximumTier) ? next : undefined
    }
    const escalate = (tier: ModelPoolTier): boolean => {
      if (!this.config.escalation.enabled || escalationCount >= this.config.maxEscalations || input.userTierOverride) return false
      const next = nextTier(tier)
      if (!next) return false
      currentInput = { ...input, userTierOverride: next, minimumTier: next, maximumTier }
      escalationCount++
      return true
    }

    while (true) {
      if (options.signal?.aborted) throw abortError()
      const decision = this.router.route(currentInput, { ...environment, excludedEntryIds: attempted })
      if (decision.status === 'selected' && decision.entryId) {
        const entry = this.config.entries.find((item) => item.id === decision.entryId)
        if (!entry) throw new ModelPoolRoutingError({ ...decision, status: 'no-candidate', reason: 'selected-entry-not-found' })
        attempted.add(entry.id)
        lastSelectedTier = entry.tier
        currentInput = { ...input, minimumTier: entry.tier, maximumTier: entry.tier }
        const startedAt = this.now()
        try {
          const value = await attempt(entry, decision, options.signal)
          const latencyMs = Math.max(0, this.now() - startedAt)
          const health = this.state.recordSuccess(entry.id, latencyMs)
          await this.options.onHealthChange?.(entry.id, health)
          return Object.freeze({
            value, entryId: entry.id, tier: entry.tier, failoverCount, escalationCount,
            attemptedEntryIds: Object.freeze([...attempted]), waitedMs, latencyMs,
          })
        } catch (error) {
          const failure = error instanceof ModelPoolProviderAttemptError ? error.failure : { kind: 'unknown' as const }
          const outcome = this.state.recordFailure(entry.id, failure)
          await this.options.onHealthChange?.(entry.id, outcome.health)
          if (outcome.disposition === 'stop-request') throw error
          if (outcome.disposition === 'skip-entry') continue
          lastProviderError = error
          if (this.config.failover.enabled && failoverCount < this.config.maxFailovers) {
            failoverCount++
            continue
          }
          if (escalate(entry.tier)) continue
          throw error
        }
      }

      if (decision.status === 'wait' && decision.retryAt) {
        const now = this.now()
        waitStartedAt ??= now
        const delay = Date.parse(decision.retryAt) - now
        const remaining = this.config.maxWaitMs - (now - waitStartedAt)
        if (delay <= 0) continue
        if (delay > remaining) {
          if (escalate(lastSelectedTier ?? decision.tier)) continue
          throw lastProviderError ?? new ModelPoolRoutingError({ ...decision, status: 'no-candidate', reason: 'maximum-wait-exceeded' })
        }
        await this.wait(delay, options.signal)
        waitedMs += delay
        continue
      }

      if (decision.status === 'no-candidate' &&
          ['no-compatible-provider', 'providers-unavailable', 'provider-not-registered', 'context-window-insufficient', 'required-capability-unavailable'].includes(decision.reason)) {
        if (escalate(lastSelectedTier ?? decision.tier)) continue
        if (lastProviderError) throw lastProviderError
      }
      throw new ModelPoolRoutingError(decision)
    }
  }
}
