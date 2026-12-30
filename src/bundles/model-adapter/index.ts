import { Context, Service } from 'cordis'
import { isAbsolute } from 'node:path'
import '../session-log/index.js'
import '../egress/index.js'
import { EgressError } from '../egress/index.js'
import { OllamaProvider, type OllamaConfig } from './providers/ollama.js'
import { OpenAICompatibleProvider, type OpenAICompatibleConfig } from './providers/openai-compatible.js'
import { Budgets, BudgetExceededError, BudgetReservationStoreError, SQLiteBudgetReservationStore, SQLiteRateLimitStore, type BudgetsConfig } from '../app-core/budgets.js'
import { BudgetGate, type CallReservation } from './budget-gate.js'
import { RateLimiter, type RateLimiterConfig, type RateLimiterStatus } from './rate-limiter.js'
import { LLMError, type CompletionRequest, type CompletionResponse, type EgressInfo, type LLMProvider } from './types.js'

export * from './types.js'
export { OllamaProvider, recoverTextToolCalls, resolveBaseUrl, type OllamaConfig } from './providers/ollama.js'
export { OpenAICompatibleProvider, type OpenAICompatibleConfig } from './providers/openai-compatible.js'
export { MockProvider } from './providers/mock.js'
export { RateLimiter, type RateLimiterConfig, type RateLimiterStatus } from './rate-limiter.js'
export { BudgetGate, CallReservation, estimateRequestTokens, DEFAULT_OUTPUT_TOKEN_RESERVE } from './budget-gate.js'

function hasSharedHardBudgetLimits(config: BudgetsConfig | undefined): boolean {
  return (['requests', 'tokens'] as const).some((metric) =>
    (['task', 'session', 'day'] as const).some((scope) => config?.[metric]?.[scope]?.hard !== undefined),
  )
}

export interface ModelAdapterConfig {
  /**
   * Request and token budgets enforced for EVERY model call through `ctx.llm` (ARCH-03): capacity is reserved before the
   * call (a call that cannot fit is refused, logged as `budget.blocked`, and never sent) and trued up with the provider's
   * reported usage afterwards. Omit for no limits.
   */
  budgets?: BudgetsConfig
  /**
   * Shared transactional budget reservations. The coding profile supplies a
   * per-project database by default when hard limits are configured. Direct
   * LLMService users may opt in explicitly.
   */
  sharedBudget?: {
    databasePath: string
    projectId: string
    /** Expected maximum provider-call duration. Default 30 minutes. */
    reservationTtlMs?: number
    /** Retention bound for abandoned reservations and idempotency records. Default 24 hours. */
    maxReservationTtlMs?: number
  }
  /**
   * Cross-process provider request windows and concurrency permits. Uses the
   * same per-project SQLite database as sharedBudget when both are configured.
   */
  sharedRateLimit?: {
    databasePath: string
    projectId: string
    principalId: string
    bucket?: string
    /** Maximum lifetime of a permit. Default 10 minutes. */
    permitTtlMs?: number
  }
  /** Output tokens reserved for a call that sets no `maxTokens`. Default 1024. */
  reserveOutputTokens?: number
  /**
   * One request limiter shared by every provider and every sub-agent (ARCH-03). Do not ALSO give a provider its own
   * `limiter`, or each call waits on both.
   */
  rateLimit?: RateLimiterConfig
  /** Name of the provider used when a request doesn't name one. */
  default?: string
  /** Built-in Ollama provider; registered as `ollama` when present. */
  ollama?: OllamaConfig
  /** Built-in OpenAI-compatible provider (OpenRouter and similar); registered under `name`. */
  openaiCompatible?: OpenAICompatibleConfig
  /**
   * Consent to send prompts to non-loopback hosts (D-022). Without `consent: true`
   * every remote provider call is refused before anything leaves the machine.
   * This is a per-binding flag, checked *in addition to* `ctx.egress`'s
   * per-project consent record (1B.1, D-029) — both must be true for a
   * remote call to go out. Kept separate from `ctx.egress` on purpose: this
   * flag says "this binding is configured to attempt remote calls at all";
   * `ctx.egress` says "this project has actually consented". Neither alone
   * is sufficient.
   */
  egress?: { consent?: boolean }
}

declare module 'cordis' {
  interface Context {
    llm: LLMService
  }
}

/**
 * `ctx.llm` — provider-agnostic model access. Depends on `ctx.log`.
 *
 * Every call is logged to the caller's session *before* the request leaves
 * the process (`model.request`) and after it resolves (`model.response` or
 * `model.error`). If the log write fails, the model is never called.
 */
export class LLMService extends Service {
  private modelPoolHandler?: { active: boolean; handler: (request: CompletionRequest, signal: AbortSignal | undefined, completeDirect: (request: CompletionRequest) => Promise<CompletionResponse>) => Promise<CompletionResponse> }
  static inject = ['log', 'egress']
  private providers = new Map<string, LLMProvider>()
  private providerEgress = new Map<string, EgressInfo>()
  private providerConsents = new Map<string, boolean>()
  private defaultName?: string
  private readonly egressConsent: boolean
  private readonly sharedBudgetConfigured: boolean
  private readonly sharedSessionBudgetRequiresId: boolean
  private readonly sharedTaskBudgetRequiresId: boolean
  private gate?: BudgetGate
  private readonly limiter?: RateLimiter

  constructor(ctx: Context, config: ModelAdapterConfig = {}) {
    super(ctx, 'llm')
    this.defaultName = config.default
    this.egressConsent = config.egress?.consent === true
    this.sharedBudgetConfigured = config.sharedBudget !== undefined
    this.sharedTaskBudgetRequiresId = config.sharedBudget !== undefined && (
      config.budgets?.requests?.task?.hard !== undefined || config.budgets?.tokens?.task?.hard !== undefined
    )
    this.sharedSessionBudgetRequiresId = config.sharedBudget !== undefined && (
      config.budgets?.requests?.session?.hard !== undefined || config.budgets?.tokens?.session?.hard !== undefined
    )
    if (config.sharedBudget) {
      if (!hasSharedHardBudgetLimits(config.budgets)) {
        throw new LLMError('config', 'sharedBudget requires at least one session/day hard budget limit', config.default ?? '(configuration)')
      }
      const { databasePath, projectId, reservationTtlMs = 30 * 60 * 1000, maxReservationTtlMs = 24 * 60 * 60 * 1000 } = config.sharedBudget
      if (typeof databasePath !== 'string' || !isAbsolute(databasePath) || typeof projectId !== 'string' || !projectId.trim()) {
        throw new LLMError('config', 'sharedBudget requires an absolute databasePath and non-empty projectId', config.default ?? '(configuration)')
      }
      if (config.budgets?.statePath) throw new LLMError('config', 'sharedBudget cannot be combined with the legacy budgets.statePath; migrate daily usage before enabling shared reservations', config.default ?? '(configuration)')
      if (!Number.isSafeInteger(reservationTtlMs) || reservationTtlMs < 1_000 || reservationTtlMs > maxReservationTtlMs) {
        throw new LLMError('config', 'sharedBudget reservationTtlMs must be at least 1000 ms and no greater than maxReservationTtlMs', config.default ?? '(configuration)')
      }
      let store: SQLiteBudgetReservationStore
      try {
        store = new SQLiteBudgetReservationStore(databasePath, { maxReservationTtlMs })
      } catch (error) {
        throw new LLMError('config', `sharedBudget configuration is invalid: ${error instanceof Error ? error.message : String(error)}`, config.default ?? '(configuration)')
      }
      this.gate = new BudgetGate(new Budgets(config.budgets), config.reserveOutputTokens, store, { projectId, reservationTtlMs })
    } else if (config.budgets) {
      this.gate = new BudgetGate(new Budgets(config.budgets), config.reserveOutputTokens)
    }
    if (config.sharedRateLimit) {
      const shared = config.sharedRateLimit
      if (!config.rateLimit) throw new LLMError('config', 'sharedRateLimit requires rateLimit configuration', config.default ?? '(configuration)')
      if (typeof shared.databasePath !== 'string' || !isAbsolute(shared.databasePath) ||
          typeof shared.projectId !== 'string' || !shared.projectId.trim() ||
          typeof shared.principalId !== 'string' || !shared.principalId.trim()) {
        throw new LLMError('config', 'sharedRateLimit requires an absolute databasePath and non-empty projectId/principalId', config.default ?? '(configuration)')
      }
      if (config.sharedBudget && (config.sharedBudget.databasePath !== shared.databasePath || config.sharedBudget.projectId !== shared.projectId)) {
        throw new LLMError('config', 'sharedBudget and sharedRateLimit must use the same per-project databasePath and projectId', config.default ?? '(configuration)')
      }
      const permitTtlMs = shared.permitTtlMs ?? 10 * 60 * 1000
      if (!Number.isSafeInteger(permitTtlMs) || permitTtlMs < 1_000 || permitTtlMs > 10 * 60 * 1000) {
        throw new LLMError('config', 'sharedRateLimit permitTtlMs must be from 1000 ms to 10 minutes', config.default ?? '(configuration)')
      }
      const store = new SQLiteRateLimitStore(shared.databasePath, { maxPermitTtlMs: permitTtlMs })
      this.limiter = new RateLimiter({
        ...config.rateLimit,
        shared: {
          store,
          projectId: shared.projectId,
          principalId: shared.principalId,
          bucket: shared.bucket,
          permitTtlMs,
        },
      })
    } else if (config.rateLimit) this.limiter = new RateLimiter(config.rateLimit)
    if (config.ollama) {
      const provider = new OllamaProvider(config.ollama)
      this.providers.set('ollama', provider)
      this.providerEgress.set('ollama', Object.freeze({ ...provider.egress }))
      this.defaultName ??= 'ollama'
    }
    if (config.openaiCompatible) {
      const name = config.openaiCompatible.name ?? 'openai-compatible'
      const provider = new OpenAICompatibleProvider({ ...config.openaiCompatible, name })
      this.providers.set(name, provider)
      this.providerEgress.set(name, Object.freeze({ ...provider.egress }))
      this.defaultName ??= name
    }
  }

  /** Register a provider. Returns a disposer; use inside `ctx.effect` so it unregisters with its plugin. */
  register(name: string, provider: LLMProvider, opts: { default?: boolean; consent?: boolean } = {}): () => void {
    if (this.providers.has(name)) throw new LLMError('config', `provider "${name}" is already registered`, name)
    const info = provider?.egress
    if (!info || typeof info.host !== 'string' || !info.host.trim() || typeof info.remote !== 'boolean') {
      throw new LLMError('config', `provider "${name}" must declare egress metadata (host and remote flag)`, name)
    }
    this.providers.set(name, provider)
    this.providerEgress.set(name, Object.freeze({ host: info.host, remote: info.remote }))
    if (opts.consent !== undefined) this.providerConsents.set(name, opts.consent)
    if (opts.default) this.defaultName = name
    return () => {
      if (this.providers.get(name) === provider) {
        this.providers.delete(name)
        this.providerEgress.delete(name)
        this.providerConsents.delete(name)
      }
      if (this.defaultName === name) this.defaultName = undefined
    }
  }

  /** The budget gate every call passes through, if any (ARCH-03). Read `status()` from it; `resetTask()` between tasks. */
  get budget(): BudgetGate | undefined {
    return this.gate
  }

  /** Attach a gate built elsewhere (e.g. one that shares its `Budgets` with the CLI). Returns a disposer. */
  useBudget(gate: BudgetGate): () => void {
    if (this.gate) throw new LLMError('config', 'a budget gate is already attached to ctx.llm', '(none)')
    this.gate = gate
    return () => {
      if (this.gate === gate) this.gate = undefined
    }
  }

  list(limit?: number): string[] {
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000)) throw new RangeError('provider list limit must be an integer from 1 to 1000')
    const result: string[] = []
    for (const name of this.providers.keys()) {
      result.push(name)
      if (limit !== undefined && result.length >= limit) break
    }
    return result
  }

  has(name: string): boolean {
    return this.providers.has(name)
  }

  /** Read-only local limiter diagnostics. Shared-store counters remain process-local here. */
  rateLimitStatus(): RateLimiterStatus | undefined {
    return this.limiter?.status()
  }

  useModelPool(handler: (request: CompletionRequest, signal: AbortSignal | undefined, completeDirect: (request: CompletionRequest) => Promise<CompletionResponse>) => Promise<CompletionResponse>): () => void {
    if (this.modelPoolHandler?.active) throw new LLMError('config', 'a model-pool completion handler is already attached', '(model-pool)')
    const registration = { active: true, handler }
    this.modelPoolHandler = registration
    return () => {
      // Mark the registration inactive before clearing it. This also makes a
      // disposer safe when a completion has already captured the registration.
      registration.active = false
      if (this.modelPoolHandler === registration) this.modelPoolHandler = undefined
    }
  }

  async complete(req: CompletionRequest, signal?: AbortSignal): Promise<CompletionResponse> {
    const request = structuredClone(req)
    const registration = this.modelPoolHandler
    if (registration?.active) {
      return registration.handler(request, signal, (direct) => this.completeDirect(direct, signal))
    }
    return this.completeDirect(request, signal)
  }

  private async completeDirect(req: CompletionRequest, signal?: AbortSignal): Promise<CompletionResponse> {
    // Snapshot at entry so an async consent check cannot make the logged prompt
    // differ from the request eventually sent to the provider.
    const request = structuredClone(req)
    if (this.sharedTaskBudgetRequiresId && (typeof request.taskId !== 'string' || !request.taskId.trim())) {
      throw new LLMError('config', 'taskId is required when shared task hard limits are configured', request.provider ?? this.defaultName ?? '(none)')
    }
    if (this.sharedSessionBudgetRequiresId && (typeof request.sessionId !== 'string' || !request.sessionId.trim())) {
      throw new LLMError('config', 'sessionId is required when shared session hard limits are configured', request.provider ?? this.defaultName ?? '(none)')
    }
    if (request.maxTokens !== undefined && (!Number.isSafeInteger(request.maxTokens) || request.maxTokens <= 0)) {
      throw new LLMError('config', 'model request: maxTokens must be a positive safe integer', request.provider ?? this.defaultName ?? '(none)')
    }
    // The budget reservation must be the same output cap the provider enforces.
    // Without this, an omitted maxTokens reserves a default but leaves generation unbounded.
    if (request.maxTokens === undefined && this.gate) request.maxTokens = this.gate.defaultOutputTokens
    const name = request.provider ?? this.defaultName
    if (!name) throw new LLMError('config', 'no provider specified and no default configured', '(none)')
    const provider = this.providers.get(name)
    if (!provider) {
      throw new LLMError('config', `unknown provider "${name}" (registered: ${this.list().join(', ') || 'none'})`, name)
    }

    const { sessionId, taskId, provider: _p, actor, routing: _routing, ...rest } = request
    const log = this.ctx.log
    const egress = this.providerEgress.get(name)
    if (!egress) throw new LLMError('config', `provider "${name}" has no validated egress metadata`, name)

    if (egress.remote) {
      // Two independent gates, both required (1B.1, D-029): this binding must be configured
      // to attempt remote calls (`egressConsent`, D-022) AND the project must have an actual,
      // persisted consent record — a project that was never asked sends nothing, whatever
      // this binding's own config says.
      const projectConsented = await this.ctx.egress.hasConsent()
      const bindingConsented = this.providerConsents.get(name) ?? this.egressConsent
      if (!projectConsented || !bindingConsented) {
        const reason = !projectConsented ? 'no_project_consent' : 'no_egress_consent'
        const message = !projectConsented
          ? `${name}: refused to send to ${egress.host} - no consent record for this project. Call \`ctx.egress.grantConsent()\` after the user accepts.`
          : `${name}: refused to send to ${egress.host} without egress consent. Set \`egress: { consent: true }\` after the user accepts.`
        await log.append(sessionId, 'model.blocked', { provider: name, host: egress.host, reason }, actor)
        throw new LLMError('consent', message, name)
      }
      try {
        this.ctx.egress.assertAllowedHost(egress.host)
      } catch (e) {
        const message = e instanceof EgressError ? e.message : String(e)
        await log.append(sessionId, 'model.blocked', { provider: name, host: egress.host, reason: 'endpoint_not_allowed' }, actor)
        throw new LLMError('consent', message, name)
      }
    }

    // Redact known secrets (1B.1) before the payload is ever logged or sent - a seeded
    // secret riding along in message content or tool output must not reach either place.
    const redacted = this.ctx.egress.redactValue(rest)

    // ARCH-03: hold budget BEFORE anything is logged as sent or leaves the process. A call that cannot fit is refused here.
    let reservation: CallReservation | undefined
    if (this.gate) {
      try {
        reservation = await this.gate.reserveAsync(redacted, sessionId, taskId)
      } catch (e) {
        if (e instanceof BudgetExceededError) {
          await log.append(sessionId, 'budget.blocked', { provider: name, metric: e.metric, scope: e.scope, status: e.status }, actor)
          throw new LLMError('budget', e.message, name)
        }
        if (this.sharedBudgetConfigured) {
          await log.append(sessionId, 'budget.blocked', { provider: name, reason: 'shared_reservation_unavailable' }, actor)
          throw new LLMError('budget', 'shared budget reservation failed; refusing to dispatch the model request', name)
        }
        if (e instanceof BudgetReservationStoreError) throw new LLMError('budget', e.message, name)
        throw e
      }
    }
    const book = async (usage: { inputTokens: number; outputTokens: number } | undefined, failed: boolean, dispatched = true) => {
      if (!reservation) return
      if (!dispatched) {
        await reservation.releaseAsync()
        return
      }
      const spent = failed ? await reservation.failAsync() : await reservation.settleAsync(usage)
      const soft = spent.flatMap((r) => r.newlySoftBreached)
      if (soft.length) await log.append(sessionId, 'budget.warning', { provider: name, softBreached: soft }, actor).catch(() => {})
    }

    // Log first; fail closed. Remote calls also record where the data goes and how much.
    const egressLog = egress ? { egress: { host: egress.host, remote: egress.remote, bytes: Buffer.byteLength(JSON.stringify(redacted)) } } : {}
    try {
      await log.append(sessionId, 'model.request', { provider: name, ...redacted, ...egressLog }, actor)
    } catch (e) {
      // Not sent, so not spent: give the hold back and let the log failure stop the call as before.
      if (reservation) await book(undefined, true, false).catch(() => {})
      throw e
    }

    let dispatchStarted = false
    let providerReturned = false
    const dispatch = () => {
      // The limiter has checked cancellation while waiting. Once it consumes a quota slot,
      // invoke the provider even if the signal just fired; the provider receives the signal.
      if (!this.limiter) signal?.throwIfAborted()
      dispatchStarted = true
      return provider.complete(redacted, signal)
    }
    try {
      const res = await (this.limiter ? this.limiter.run(dispatch, signal) : dispatch())
      providerReturned = true
      const out: CompletionResponse = { provider: name, ...res }
      try {
        await book(out.usage, false)
      } catch {
        await log.append(sessionId, 'budget.accounting_error', { provider: name, reason: 'shared_settlement_failed' }, actor).catch(() => {})
        throw new LLMError('budget', 'provider returned a response but shared budget settlement failed; the reservation may remain held until expiry', name)
      }
      await log.append(
        sessionId,
        'model.response',
        { provider: name, model: out.model, text: out.text, toolCalls: out.toolCalls, stopReason: out.stopReason, usage: out.usage, ...(out.recoveredToolCalls ? { recoveredToolCalls: out.recoveredToolCalls } : {}) },
        actor,
      )
      return out
    } catch (e: any) {
      const err = e instanceof LLMError ? e : new LLMError('unknown', `${name}: ${e?.message ?? String(e)}`, name)
      if (!providerReturned) await book(undefined, true, dispatchStarted).catch(() => {}) // only charge a failed request after provider dispatch began
      await log.append(sessionId, 'model.error', { provider: name, kind: err.kind, status: err.status, message: err.message }, actor)
      throw err
    }
  }
}

export const name = 'bundle-model-adapter'
export function apply(ctx: Context, config: ModelAdapterConfig = {}) {
  ctx.plugin(LLMService, config)
}
