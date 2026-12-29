/** Per-entry rate limits, token/USD reservations and append-only attempt audit. */
import { randomUUID } from 'node:crypto'
import { RateLimiter } from '../model-adapter/rate-limiter.js'
import { LLMError } from '../model-adapter/types.js'
import { ModelPoolProviderAttemptError } from './attempt-runner.js'
import type { ModelPoolAttempt, ModelPoolEntryConfig, ModelPoolFailure, ModelPoolRole } from './types.js'
import type { ModelPoolBudgetReservation, ModelPoolSQLiteStore } from './persistence.js'

export interface ModelPoolUsage {
  readonly inputTokens: number
  readonly outputTokens: number
}

export interface ModelPoolExecuteOptions extends ModelPoolExecutionContext {
  readonly signal?: AbortSignal
  readonly usageOf?: (result: unknown) => ModelPoolUsage
}

export interface ModelPoolExecutionContext {
  readonly requestId?: string
  readonly taskId?: string
  readonly sessionId: string
  readonly estimatedInputTokens: number
  readonly estimatedOutputTokens: number
  readonly selectionReason?: string
}

export interface ModelPoolAccountingOptions {
  readonly now?: () => number
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  readonly onAttempt: (attempt: ModelPoolAttempt) => void | Promise<void>
  readonly persistence?: ModelPoolSQLiteStore
}

export class ModelPoolBudgetError extends Error {
  override name = 'ModelPoolBudgetError'
}

export class ModelPoolAuditError extends Error {
  override name = 'ModelPoolAuditError'
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
  }
}

interface UsageTotals { tokens: number; costUsd: number }
interface Reservation {
  settle(usage: ModelPoolUsage): void
  fail(): void
  release(): void
}

function validTokens(value: unknown, name: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new RangeError(`modelPool: ${name} must be a non-negative safe integer`)
  return value as number
}

function costUsd(entry: ModelPoolEntryConfig, usage: ModelPoolUsage): number {
  return ((usage.inputTokens * (entry.inputCostUsdPerMillionTokens ?? 0)) +
    (usage.outputTokens * (entry.outputCostUsdPerMillionTokens ?? 0))) / 1_000_000
}

function empty(): UsageTotals { return { tokens: 0, costUsd: 0 } }

function add(target: UsageTotals, value: UsageTotals, sign = 1): void {
  target.tokens += value.tokens * sign
  target.costUsd += value.costUsd * sign
}

export class ModelPoolBudgetLedger {
  private readonly taskUsed = new Map<string, UsageTotals>()
  private readonly taskReserved = new Map<string, UsageTotals>()
  private readonly dayUsed = new Map<string, UsageTotals>()
  private readonly dayReserved = new Map<string, UsageTotals>()
  private dayKey = ''

  constructor(private readonly now: () => number = Date.now, private readonly maxTrackedTasks = 10_000) {}

  reserve(entry: ModelPoolEntryConfig, context: ModelPoolExecutionContext): Reservation {
    const inputTokens = validTokens(context.estimatedInputTokens, 'estimatedInputTokens')
    const outputTokens = validTokens(context.estimatedOutputTokens, 'estimatedOutputTokens')
    const estimatedTokens = inputTokens + outputTokens
    if (!Number.isSafeInteger(estimatedTokens)) throw new RangeError('modelPool: estimated token total exceeds safe integer range')
    const estimated: UsageTotals = {
      tokens: estimatedTokens,
      costUsd: costUsd(entry, { inputTokens, outputTokens }),
    }
    const hasTaskBudget = entry.maxTokensPerTask !== undefined || entry.maxCostUsdPerTask !== undefined
    if (hasTaskBudget && !context.taskId) throw new ModelPoolBudgetError('modelPool: taskId is required for per-task model budgets')
    const taskKey = hasTaskBudget ? `${entry.id}:${context.taskId}` : undefined
    const day = new Date(this.now()).toISOString().slice(0, 10)
    if (day !== this.dayKey) {
      this.dayKey = day
      this.dayUsed.clear()
      this.dayReserved.clear()
    }
    const dayKey = `${entry.id}:${day}`
    if (taskKey && !this.taskUsed.has(taskKey) && !this.taskReserved.has(taskKey) && this.taskUsed.size >= this.maxTrackedTasks) {
      throw new ModelPoolBudgetError('modelPool: active task budget ledger is full; finish completed tasks before starting more')
    }
    const taskUsed = taskKey ? this.taskUsed.get(taskKey) ?? empty() : empty()
    const taskReserved = taskKey ? this.taskReserved.get(taskKey) ?? empty() : empty()
    const dayUsed = this.dayUsed.get(dayKey) ?? empty()
    const dayReserved = this.dayReserved.get(dayKey) ?? empty()
    this.assertLimit(taskUsed.tokens + taskReserved.tokens + estimated.tokens, entry.maxTokensPerTask, 'per-task token')
    this.assertLimit(dayUsed.tokens + dayReserved.tokens + estimated.tokens, entry.maxTokensPerDay, 'daily token')
    this.assertLimit(taskUsed.costUsd + taskReserved.costUsd + estimated.costUsd, entry.maxCostUsdPerTask, 'per-task USD')
    this.assertLimit(dayUsed.costUsd + dayReserved.costUsd + estimated.costUsd, entry.maxCostUsdPerDay, 'daily USD')
    if (taskKey) {
      this.taskUsed.set(taskKey, taskUsed)
      const held = { ...taskReserved }; add(held, estimated); this.taskReserved.set(taskKey, held)
    }
    const dayHeld = { ...dayReserved }; add(dayHeld, estimated); this.dayReserved.set(dayKey, dayHeld)

    let done = false
    const finish = (actual: UsageTotals, charge: boolean): void => {
      if (done) return
      done = true
      if (taskKey) {
        const held = this.taskReserved.get(taskKey) ?? empty()
        add(held, estimated, -1)
        if (held.tokens <= 0 && held.costUsd <= 0) this.taskReserved.delete(taskKey)
        else this.taskReserved.set(taskKey, held)
        if (charge) {
          const used = this.taskUsed.get(taskKey) ?? empty()
          add(used, actual)
          this.taskUsed.set(taskKey, used)
        }
      }
      const heldDay = this.dayReserved.get(dayKey) ?? empty()
      add(heldDay, estimated, -1)
      if (heldDay.tokens <= 0 && heldDay.costUsd <= 0) this.dayReserved.delete(dayKey)
      else this.dayReserved.set(dayKey, heldDay)
      if (charge) {
        const usedDay = this.dayUsed.get(dayKey) ?? empty()
        add(usedDay, actual)
        this.dayUsed.set(dayKey, usedDay)
      }
    }
    return {
      settle: (usage) => {
        const actualInput = validTokens(usage.inputTokens, 'actual inputTokens')
        const actualOutput = validTokens(usage.outputTokens, 'actual outputTokens')
        const actual: UsageTotals = { tokens: actualInput + actualOutput, costUsd: costUsd(entry, { inputTokens: actualInput, outputTokens: actualOutput }) }
        finish(actual, true)
        this.assertLimit((taskKey ? this.taskUsed.get(taskKey)?.tokens ?? 0 : 0), entry.maxTokensPerTask, 'actual per-task token')
        this.assertLimit(this.dayUsed.get(dayKey)?.tokens ?? 0, entry.maxTokensPerDay, 'actual daily token')
        this.assertLimit((taskKey ? this.taskUsed.get(taskKey)?.costUsd ?? 0 : 0), entry.maxCostUsdPerTask, 'actual per-task USD')
        this.assertLimit(this.dayUsed.get(dayKey)?.costUsd ?? 0, entry.maxCostUsdPerDay, 'actual daily USD')
      },
      fail: () => finish({ tokens: inputTokens, costUsd: costUsd(entry, { inputTokens, outputTokens: 0 }) }, true),
      release: () => finish(empty(), false),
    }
  }

  clearTask(taskId: string): void {
    const suffix = `:${taskId}`
    for (const key of this.taskUsed.keys()) if (key.endsWith(suffix)) this.taskUsed.delete(key)
    for (const key of this.taskReserved.keys()) if (key.endsWith(suffix)) this.taskReserved.delete(key)
  }

  private assertLimit(value: number, limit: number | undefined, label: string): void {
    if (limit !== undefined && value > limit) throw new ModelPoolBudgetError(`modelPool: ${label} budget exceeded (${value}/${limit})`)
  }
}

function failureFor(error: unknown): ModelPoolFailure {
  if (error instanceof ModelPoolProviderAttemptError) return error.failure
  if (error instanceof LLMError) return { kind: error.kind, ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}) }
  if (error instanceof Error && error.name === 'AbortError') return { kind: 'cancelled' }
  return { kind: 'unknown' }
}

export class ModelPoolAccounting {
  private readonly now: () => number
  private readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  private readonly limiters = new Map<string, RateLimiter>()
  readonly budgets: ModelPoolBudgetLedger

  constructor(private readonly options: ModelPoolAccountingOptions) {
    this.now = options.now ?? Date.now
    this.sleep = options.sleep
    this.budgets = new ModelPoolBudgetLedger(this.now)
  }

  async run<T>(
    entry: ModelPoolEntryConfig,
    role: ModelPoolRole,
    context: ModelPoolExecutionContext,
    attempt: () => Promise<T>,
    signal?: AbortSignal,
    usageOf?: (result: T) => ModelPoolUsage,
  ): Promise<T> {
    const requestId = context.requestId ?? randomUUID()
    const startedAt = this.now()
    let reservation: Reservation
    let persistedReservations: readonly ModelPoolBudgetReservation[] = []
    try {
      if (this.options.persistence) {
        persistedReservations = await this.options.persistence.reserveBudget({
          entryId: entry.id, ...(context.taskId ? { taskId: context.taskId } : {}),
          inputTokens: context.estimatedInputTokens, outputTokens: context.estimatedOutputTokens,
          costUsd: costUsd(entry, { inputTokens: context.estimatedInputTokens, outputTokens: context.estimatedOutputTokens }),
          ...(entry.maxTokensPerTask !== undefined ? { maxTokensPerTask: entry.maxTokensPerTask } : {}),
          ...(entry.maxTokensPerDay !== undefined ? { maxTokensPerDay: entry.maxTokensPerDay } : {}),
          ...(entry.maxCostUsdPerTask !== undefined ? { maxCostUsdPerTask: entry.maxCostUsdPerTask } : {}),
          ...(entry.maxCostUsdPerDay !== undefined ? { maxCostUsdPerDay: entry.maxCostUsdPerDay } : {}),
        })
      }
      reservation = this.budgets.reserve(entry, context)
    } catch (error) {
      if (persistedReservations.length && this.options.persistence) await this.options.persistence.releaseBudget(persistedReservations).catch(() => undefined)
      await this.audit({
        requestId, ...(context.taskId ? { taskId: context.taskId } : {}), sessionId: context.sessionId,
        ...(context.selectionReason ? { selectionReason: context.selectionReason } : {}),
        entryId: entry.id, tier: entry.tier, role, outcome: 'blocked', reason: 'budget',
        latencyMs: 0, createdAt: new Date(this.now()).toISOString(),
      })
      throw new ModelPoolProviderAttemptError({ kind: 'budget' }, error instanceof Error ? error.message : 'modelPool budget reservation failed', { cause: error })
    }

    let dispatched = false
    let result: T
    try {
      result = await this.limiter(entry).run(() => {
        dispatched = true
        return attempt()
      }, signal)
    } catch (error) {
      if (dispatched) {
        reservation.fail()
        await this.options.persistence?.settleBudget(persistedReservations, {
          inputTokens: context.estimatedInputTokens, outputTokens: 0,
          costUsd: costUsd(entry, { inputTokens: context.estimatedInputTokens, outputTokens: 0 }),
        })
      } else {
        reservation.release()
        await this.options.persistence?.releaseBudget(persistedReservations)
      }
      const failure = failureFor(error)
      await this.audit({
        requestId, ...(context.taskId ? { taskId: context.taskId } : {}), sessionId: context.sessionId,
        ...(context.selectionReason ? { selectionReason: context.selectionReason } : {}),
        entryId: entry.id, tier: entry.tier, role,
        outcome: failure.kind === 'cancelled' ? 'cancelled' : dispatched ? 'failure' : 'blocked',
        reason: failure.kind,
        ...(dispatched ? { inputTokens: context.estimatedInputTokens } : {}),
        latencyMs: Math.max(0, this.now() - startedAt), createdAt: new Date(this.now()).toISOString(),
      })
      if (error instanceof ModelPoolProviderAttemptError) throw error
      throw new ModelPoolProviderAttemptError(failure, error instanceof Error ? error.message : 'modelPool provider attempt failed', { cause: error })
    }

    let usage: ModelPoolUsage
    try {
      usage = usageOf ? usageOf(result) : { inputTokens: context.estimatedInputTokens, outputTokens: context.estimatedOutputTokens }
    } catch (error) {
      reservation.fail()
      await this.options.persistence?.settleBudget(persistedReservations, {
        inputTokens: context.estimatedInputTokens, outputTokens: 0,
        costUsd: costUsd(entry, { inputTokens: context.estimatedInputTokens, outputTokens: 0 }),
      })
      await this.audit({
        requestId, ...(context.taskId ? { taskId: context.taskId } : {}), sessionId: context.sessionId,
        entryId: entry.id, tier: entry.tier, role, outcome: 'failure', reason: 'unknown',
        inputTokens: context.estimatedInputTokens,
        latencyMs: Math.max(0, this.now() - startedAt), createdAt: new Date(this.now()).toISOString(),
      })
      throw new ModelPoolProviderAttemptError({ kind: 'unknown' }, error instanceof Error ? error.message : 'modelPool usage extraction failed', { cause: error })
    }
    try {
      reservation.settle(usage)
      await this.options.persistence?.settleBudget(persistedReservations, {
        inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costUsd: costUsd(entry, usage),
      })
    } catch (error) {
      const kind = error instanceof ModelPoolBudgetError ? 'budget' : 'unknown'
      await this.audit({
        requestId, ...(context.taskId ? { taskId: context.taskId } : {}), sessionId: context.sessionId,
        entryId: entry.id, tier: entry.tier, role, outcome: 'failure', reason: kind,
        inputTokens: usage.inputTokens, outputTokens: usage.outputTokens,
        latencyMs: Math.max(0, this.now() - startedAt), createdAt: new Date(this.now()).toISOString(),
      })
      throw new ModelPoolProviderAttemptError({ kind }, error instanceof Error ? error.message : 'modelPool usage settlement failed', { cause: error })
    }

    const latencyMs = Math.max(0, this.now() - startedAt)
    const actualCost = costUsd(entry, usage)
    await this.audit({
      requestId, ...(context.taskId ? { taskId: context.taskId } : {}), sessionId: context.sessionId,
      ...(context.selectionReason ? { selectionReason: context.selectionReason } : {}),
      entryId: entry.id, tier: entry.tier, role, outcome: 'success',
      inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costUsd: actualCost,
      latencyMs, createdAt: new Date(this.now()).toISOString(),
    })
    return result
  }

  async clearTask(taskId: string): Promise<void> {
    this.budgets.clearTask(taskId)
    await this.options.persistence?.clearTask(taskId)
  }

  private limiter(entry: ModelPoolEntryConfig): RateLimiter {
    let limiter = this.limiters.get(entry.id)
    if (!limiter) {
      limiter = new RateLimiter({
        perMinute: entry.perMinute,
        perDay: entry.perDay,
        maxConcurrent: entry.maxConcurrent,
        maxPending: entry.maxPending,
        provider: `model-pool:${entry.id}`,
        now: this.now,
        ...(this.sleep ? { sleep: this.sleep } : {}),
      })
      this.limiters.set(entry.id, limiter)
    }
    return limiter
  }

  private async audit(attempt: ModelPoolAttempt): Promise<void> {
    try {
      await this.options.onAttempt(Object.freeze(attempt))
    } catch (error) {
      throw new ModelPoolAuditError('modelPool: required attempt audit append failed; refusing to continue or fail over', { cause: error })
    }
  }
}
