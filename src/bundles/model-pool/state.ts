/** Injected-clock provider health state machine for bounded model-pool retries. */
import type { ModelPoolEntryHealth, ModelPoolFailure, ModelPoolFailureKind } from './types.js'

export class ModelPoolStateError extends Error {
  override name = 'ModelPoolStateError'
}

export interface ModelPoolClock {
  now(): number
}

export interface ModelPoolStateOptions {
  readonly clock?: ModelPoolClock
  readonly baseBackoffMs?: number
  readonly maxBackoffMs?: number
  readonly maxRetryAfterMs?: number
}

export type ModelPoolFailureDisposition = 'retry-entry' | 'stop-request' | 'skip-entry'

interface MutableEntryState {
  state: ModelPoolEntryHealth['state']
  consecutiveFailures: number
  lastFailureAt?: string
  retryAt?: number
  lastSuccessAt?: string
  averageLatencyMs?: number
  latencySamples: number
  lastFailureKind?: ModelPoolFailureKind
}

const TRANSIENT_FAILURES = new Set<ModelPoolFailureKind>(['rate_limit', 'server', 'network', 'timeout'])
const STOP_REQUEST_FAILURES = new Set<ModelPoolFailureKind>(['budget', 'invalid_request', 'config', 'cancelled', 'unknown'])

function iso(value: number): string {
  return new Date(value).toISOString()
}

function nextUtcMidnight(now: number): number {
  const date = new Date(now)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1)
}

function quotaReset(value: string | number | undefined, now: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > now) return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed) && parsed > now) return parsed
  }
  return nextUtcMidnight(now)
}

export class ModelPoolStateMachine {
  private readonly clock: ModelPoolClock
  private readonly baseBackoffMs: number
  private readonly maxBackoffMs: number
  private readonly maxRetryAfterMs: number
  private readonly entries = new Map<string, MutableEntryState>()

  constructor(options: ModelPoolStateOptions = {}) {
    this.clock = options.clock ?? { now: () => Date.now() }
    this.baseBackoffMs = options.baseBackoffMs ?? 5_000
    this.maxBackoffMs = options.maxBackoffMs ?? 5 * 60_000
    this.maxRetryAfterMs = options.maxRetryAfterMs ?? 24 * 60 * 60_000
    if (!Number.isSafeInteger(this.baseBackoffMs) || this.baseBackoffMs < 1 ||
        !Number.isSafeInteger(this.maxBackoffMs) || this.maxBackoffMs < this.baseBackoffMs ||
        !Number.isSafeInteger(this.maxRetryAfterMs) || this.maxRetryAfterMs < 1) {
      throw new RangeError('modelPool: invalid state-machine timing limits')
    }
  }

  register(entryId: string, enabled = true): ModelPoolEntryHealth {
    this.assertEntryId(entryId)
    if (typeof enabled !== 'boolean') throw new TypeError('modelPool: enabled must be boolean')
    if (this.entries.has(entryId)) throw new ModelPoolStateError(`modelPool: entry ${entryId} is already registered`)
    const state: MutableEntryState = { state: enabled ? 'ready' : 'disabled', consecutiveFailures: 0, latencySamples: 0 }
    this.entries.set(entryId, state)
    return this.snapshot(state)
  }

  restore(entryId: string, health: ModelPoolEntryHealth): ModelPoolEntryHealth {
    const state = this.required(entryId)
    if (!health || !['ready', 'cooling', 'exhausted', 'blocked', 'disabled'].includes(health.state) ||
        (health.lastFailureKind !== undefined && !['rate_limit','server','network','timeout','quota','auth','payment','budget','invalid_request','config','consent','cancelled','unknown'].includes(health.lastFailureKind)) ||
        !Number.isSafeInteger(health.consecutiveFailures) || health.consecutiveFailures < 0 ||
        (health.averageLatencyMs !== undefined && (!Number.isFinite(health.averageLatencyMs) || health.averageLatencyMs < 0))) {
      throw new ModelPoolStateError('modelPool: persisted provider health is invalid')
    }
    for (const value of [health.lastFailureAt, health.retryAt, health.lastSuccessAt]) {
      if (value !== undefined && !Number.isFinite(Date.parse(value))) throw new ModelPoolStateError('modelPool: persisted provider health timestamp is invalid')
    }
    state.state = health.state
    state.consecutiveFailures = health.consecutiveFailures
    state.lastFailureAt = health.lastFailureAt
    state.retryAt = health.retryAt === undefined ? undefined : Date.parse(health.retryAt)
    state.lastSuccessAt = health.lastSuccessAt
    state.averageLatencyMs = health.averageLatencyMs
    state.latencySamples = health.averageLatencyMs === undefined ? 0 : 1
    state.lastFailureKind = health.lastFailureKind
    this.refresh(state)
    return this.snapshot(state)
  }

  get(entryId: string): ModelPoolEntryHealth {
    const state = this.required(entryId)
    this.refresh(state)
    return this.snapshot(state)
  }

  list(): Readonly<Record<string, ModelPoolEntryHealth>> {
    const result: Record<string, ModelPoolEntryHealth> = {}
    for (const [id, state] of this.entries) {
      this.refresh(state)
      result[id] = this.snapshot(state)
    }
    return Object.freeze(result)
  }

  setEnabled(entryId: string, enabled: boolean): ModelPoolEntryHealth {
    const state = this.required(entryId)
    if (typeof enabled !== 'boolean') throw new TypeError('modelPool: enabled must be boolean')
    if (!enabled) {
      state.state = 'disabled'
      state.retryAt = undefined
    } else if (state.state === 'disabled') {
      state.state = 'ready'
      state.consecutiveFailures = 0
      state.lastFailureKind = undefined
      state.retryAt = undefined
    }
    return this.snapshot(state)
  }

  reset(entryId: string): ModelPoolEntryHealth {
    const state = this.required(entryId)
    state.state = 'ready'
    state.consecutiveFailures = 0
    state.lastFailureAt = undefined
    state.retryAt = undefined
    state.lastFailureKind = undefined
    return this.snapshot(state)
  }

  recordSuccess(entryId: string, latencyMs: number): ModelPoolEntryHealth {
    const state = this.required(entryId)
    if (!Number.isFinite(latencyMs) || latencyMs < 0) throw new RangeError('modelPool: latencyMs must be a non-negative finite number')
    if (state.state === 'disabled') throw new ModelPoolStateError('modelPool: cannot record success for a disabled entry')
    const now = this.clock.now()
    state.state = 'ready'
    state.consecutiveFailures = 0
    state.retryAt = undefined
    state.lastFailureKind = undefined
    state.lastSuccessAt = iso(now)
    state.averageLatencyMs = state.latencySamples === 0 ? latencyMs : state.averageLatencyMs! * 0.8 + latencyMs * 0.2
    state.latencySamples++
    return this.snapshot(state)
  }

  recordFailure(entryId: string, failure: ModelPoolFailure): { disposition: ModelPoolFailureDisposition; health: ModelPoolEntryHealth } {
    const state = this.required(entryId)
    if (state.state === 'disabled') throw new ModelPoolStateError('modelPool: cannot record failure for a disabled entry')
    if (!failure || typeof failure !== 'object' || !failure.kind) throw new TypeError('modelPool: failure kind is required')
    const now = this.clock.now()
    if (failure.kind === 'consent') return { disposition: 'skip-entry', health: this.snapshot(state) }
    if (STOP_REQUEST_FAILURES.has(failure.kind)) return { disposition: 'stop-request', health: this.snapshot(state) }

    state.consecutiveFailures++
    state.lastFailureAt = iso(now)
    state.lastFailureKind = failure.kind

    if (TRANSIENT_FAILURES.has(failure.kind)) {
      const retryAfter = failure.retryAfterMs
      const delay = Number.isSafeInteger(retryAfter) && retryAfter! >= 0
        ? Math.min(retryAfter!, this.maxRetryAfterMs)
        : Math.min(this.baseBackoffMs * 2 ** Math.min(state.consecutiveFailures - 1, 16), this.maxBackoffMs)
      state.state = 'cooling'
      state.retryAt = now + delay
      return { disposition: 'retry-entry', health: this.snapshot(state) }
    }

    if (failure.kind === 'quota') {
      state.state = 'exhausted'
      state.retryAt = quotaReset(failure.quotaResetAt, now)
      return { disposition: 'retry-entry', health: this.snapshot(state) }
    }

    if (failure.kind === 'auth' || failure.kind === 'payment') {
      state.state = 'blocked'
      state.retryAt = undefined
      return { disposition: 'retry-entry', health: this.snapshot(state) }
    }

    return { disposition: 'stop-request', health: this.snapshot(state) }
  }

  nextAvailableAt(entryIds: readonly string[]): number | undefined {
    const now = this.clock.now()
    const candidates: number[] = []
    for (const id of entryIds) {
      const state = this.required(id)
      this.refresh(state)
      if (state.state === 'ready') return now
      if ((state.state === 'cooling' || state.state === 'exhausted') && state.retryAt !== undefined) candidates.push(state.retryAt)
    }
    return candidates.length ? Math.min(...candidates) : undefined
  }

  canWait(entryIds: readonly string[], maxWaitMs: number): number | undefined {
    if (!Number.isSafeInteger(maxWaitMs) || maxWaitMs < 0) throw new RangeError('modelPool: maxWaitMs must be a non-negative integer')
    const next = this.nextAvailableAt(entryIds)
    const now = this.clock.now()
    return next !== undefined && next > now && next - now <= maxWaitMs ? next : undefined
  }

  private refresh(state: MutableEntryState): void {
    if ((state.state === 'cooling' || state.state === 'exhausted') && state.retryAt !== undefined && state.retryAt <= this.clock.now()) {
      state.state = 'ready'
      state.retryAt = undefined
      state.lastFailureKind = undefined
    }
  }

  private snapshot(state: MutableEntryState): ModelPoolEntryHealth {
    return Object.freeze({
      state: state.state,
      consecutiveFailures: state.consecutiveFailures,
      ...(state.lastFailureAt ? { lastFailureAt: state.lastFailureAt } : {}),
      ...(state.retryAt !== undefined ? { retryAt: iso(state.retryAt) } : {}),
      ...(state.lastSuccessAt ? { lastSuccessAt: state.lastSuccessAt } : {}),
      ...(state.averageLatencyMs !== undefined ? { averageLatencyMs: state.averageLatencyMs } : {}),
      ...(state.lastFailureKind ? { lastFailureKind: state.lastFailureKind } : {}),
    })
  }

  private required(entryId: string): MutableEntryState {
    this.assertEntryId(entryId)
    const state = this.entries.get(entryId)
    if (!state) throw new ModelPoolStateError(`modelPool: unknown entry ${entryId}`)
    return state
  }

  private assertEntryId(entryId: string): void {
    if (typeof entryId !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(entryId)) throw new TypeError('modelPool: entry id is invalid')
  }
}
