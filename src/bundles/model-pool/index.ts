/** Disabled-by-default Cordis service exposing the validated model-pool registry. */
import { Service, type Context } from 'cordis'
import { estimateRequestTokens, type CompletionRequest, type CompletionResponse, type LLMProvider } from '../model-adapter/index.js'
import { DEFAULT_MODEL_POOL_CONFIG, validateModelPoolConfig } from './config.js'
import type { ModelPoolAttempt, ModelPoolConfig, ModelPoolEntryConfig, ModelPoolFailure, ModelPoolRoutingEnvironment, ModelPoolTier, ModelRouteDecision, ModelRoutingInput } from './types.js'
import { ModelPoolStateMachine } from './state.js'
import { ModelPoolRouter } from './router.js'
import { ModelPoolAttemptRunner, type ModelPoolAttemptRunResult } from './attempt-runner.js'
import { ModelPoolAccounting, type ModelPoolExecuteOptions, type ModelPoolUsage } from './accounting.js'
import { ModelPoolSQLiteStore } from './persistence.js'

interface RegisteredEntry {
  readonly providerAlias: string
  readonly host: string
  readonly dispose: () => void
}

function tierRank(tier: ModelPoolTier): number {
  return tier === 'small' ? 0 : tier === 'medium' ? 1 : 2
}

export class ModelPoolService extends Service {
  static inject = ['llm', 'egress', 'log']

  private configValue: ModelPoolConfig
  readonly state: ModelPoolStateMachine
  private routerValue: ModelPoolRouter
  private attemptRunnerValue: ModelPoolAttemptRunner
  readonly accounting: ModelPoolAccounting
  readonly persistence?: ModelPoolSQLiteStore
  private readonly registered = new Map<string, RegisteredEntry>()
  private lastActiveEntryId?: string
  private lastSwitchAt?: string
  private lastAttemptAt?: string
  private lastAttempt?: ModelPoolAttempt
  private totalFailovers = 0
  private totalEscalations = 0
  private readonly requestAttemptState = new Map<string, { entryId: string; tier: ModelPoolTier }>()
  private initializePromise?: Promise<void>
  private readonly disposeModelPoolHook: () => void

  constructor(ctx: Context, config: unknown = DEFAULT_MODEL_POOL_CONFIG) {
    super(ctx, 'modelPool')
    this.configValue = validateModelPoolConfig(config)
    this.state = new ModelPoolStateMachine()
    for (const entry of this.configValue.entries) this.state.register(entry.id, this.configValue.enabled && entry.enabled)
    this.persistence = this.configValue.persistence ? new ModelPoolSQLiteStore(this.configValue.persistence) : undefined
    this.routerValue = new ModelPoolRouter(this.configValue, this.state)
    this.attemptRunnerValue = this.createAttemptRunner()
    this.accounting = new ModelPoolAccounting({
      ...(this.persistence ? { persistence: this.persistence } : {}),
      onAttempt: async (attempt) => {
        if (!ctx.log?.append) throw new Error('modelPool: session log is required for provider attempt audit')
        await ctx.log.append(attempt.sessionId, 'model.pool.attempt', attempt, 'model-pool')
        const previous = this.requestAttemptState.get(attempt.requestId)
        if (previous) {
          if (previous.entryId !== attempt.entryId) {
            this.totalFailovers++
            this.lastSwitchAt = attempt.createdAt
          }
          if (tierRank(attempt.tier) > tierRank(previous.tier)) this.totalEscalations++
          this.requestAttemptState.delete(attempt.requestId)
        }
        this.requestAttemptState.set(attempt.requestId, { entryId: attempt.entryId, tier: attempt.tier })
        if (this.requestAttemptState.size > 256) {
          const oldest = this.requestAttemptState.keys().next().value
          if (oldest !== undefined) this.requestAttemptState.delete(oldest)
        }
        this.lastActiveEntryId = attempt.entryId
        this.lastAttemptAt = attempt.createdAt
        this.lastAttempt = attempt
      },
    })
    this.disposeModelPoolHook = ctx.llm.useModelPool((request, signal, completeDirect) =>
      this.completeFromLlm(request, signal, completeDirect),
    )
    ctx.effect(() => () => {
      this.disposeModelPoolHook()
      for (const item of this.registered.values()) item.dispose()
      this.registered.clear()
    })
  }

  get config(): ModelPoolConfig { return this.configValue }
  get router(): ModelPoolRouter { return this.routerValue }
  get attemptRunner(): ModelPoolAttemptRunner { return this.attemptRunnerValue }

  private createAttemptRunner(): ModelPoolAttemptRunner {
    return new ModelPoolAttemptRunner(this.configValue, this.routerValue, this.state, {
      onHealthChange: async (entryId, health) => this.persistence?.saveHealth(entryId, health),
    })
  }

  private rebuildRouter(): void {
    this.routerValue = new ModelPoolRouter(this.configValue, this.state)
    this.attemptRunnerValue = this.createAttemptRunner()
  }

  async initialize(): Promise<void> {
    if (!this.persistence) return
    if (!this.initializePromise) this.initializePromise = (async () => {
      await this.persistence!.ready()
      const saved = await this.persistence!.listHealth()
      for (const [entryId, health] of Object.entries(saved)) {
        const entry = this.configValue.entries.find((candidate) => candidate.id === entryId)
        if (this.configValue.enabled && entry?.enabled) this.state.restore(entryId, health)
      }
    })()
    await this.initializePromise
  }

  get enabled(): boolean { return this.configValue.enabled }

  get entries(): readonly ModelPoolEntryConfig[] { return this.configValue.entries }

  async addEntry(value: unknown): Promise<ModelPoolEntryConfig> {
    const next = validateModelPoolConfig({ ...this.configValue, entries: [...this.configValue.entries, value] })
    const entry = next.entries.find((candidate) => !this.configValue.entries.some((existing) => existing.id === candidate.id))
    if (!entry) throw new TypeError('modelPool: new entry could not be identified')
    this.state.register(entry.id, this.configValue.enabled && entry.enabled)
    this.configValue = next
    this.rebuildRouter()
    const saved = await this.persistence?.getHealth(entry.id)
    if (saved && this.configValue.enabled && entry.enabled) this.state.restore(entry.id, saved)
    return entry
  }

  async updateEntry(entryId: string, changes: Partial<Omit<ModelPoolEntryConfig, 'id' | 'bindingConsent'>>): Promise<ModelPoolEntryConfig> {
    const current = this.configValue.entries.find((entry) => entry.id === entryId)
    if (!current) throw new TypeError('modelPool: entry was not found')
    const nextEntry = { ...current, ...changes, bindingConsent: false as const }
    const next = validateModelPoolConfig({ ...this.configValue, entries: this.configValue.entries.map((entry) => entry.id === entryId ? nextEntry : entry) })
    const normalized = next.entries.find((entry) => entry.id === entryId)!
    if (!normalized.enabled || normalized.provider !== current.provider) this.unregisterProvider(entryId)
    this.state.setEnabled(entryId, next.enabled && normalized.enabled)
    this.configValue = next
    this.rebuildRouter()
    await this.persistence?.saveHealth(entryId, this.state.get(entryId))
    return normalized
  }

  async removeEntry(entryId: string): Promise<boolean> {
    const current = this.configValue.entries.find((entry) => entry.id === entryId)
    if (!current) return false
    this.unregisterProvider(entryId)
    const health = this.state.setEnabled(entryId, false)
    await this.persistence?.saveHealth(entryId, health)
    this.configValue = validateModelPoolConfig({ ...this.configValue, entries: this.configValue.entries.filter((entry) => entry.id !== entryId) })
    this.rebuildRouter()
    return true
  }

  async updateSettings(settings: {
    enabled: boolean
    policyVersion: number
    defaultTier: ModelPoolConfig['defaultTier']
    minimumTier: ModelPoolConfig['minimumTier']
    maximumTier: ModelPoolConfig['maximumTier']
    maxFailovers: number
    maxEscalations: number
    maxWaitMs: number
    failoverEnabled: boolean
    escalationEnabled: boolean
  }): Promise<void> {
    const next = validateModelPoolConfig({
      ...this.configValue,
      enabled: settings.enabled,
      policyVersion: settings.policyVersion,
      defaultTier: settings.defaultTier,
      minimumTier: settings.minimumTier,
      maximumTier: settings.maximumTier,
      maxFailovers: settings.maxFailovers,
      maxEscalations: settings.maxEscalations,
      maxWaitMs: settings.maxWaitMs,
      failover: { enabled: settings.failoverEnabled },
      escalation: { enabled: settings.escalationEnabled },
    })
    this.configValue = next
    for (const entry of next.entries) {
      const health = this.state.setEnabled(entry.id, next.enabled && entry.enabled)
      await this.persistence?.saveHealth(entry.id, health)
    }
    await this.persistence?.saveSettings(settings)
    this.rebuildRouter()
  }

  async setEnabled(enabled: boolean): Promise<void> {
    if (typeof enabled !== 'boolean') throw new TypeError('modelPool: enabled must be boolean')
    this.configValue = validateModelPoolConfig({ ...this.configValue, enabled })
    for (const entry of this.configValue.entries) {
      const health = this.state.setEnabled(entry.id, enabled && entry.enabled)
      await this.persistence?.saveHealth(entry.id, health)
    }
    this.rebuildRouter()
  }

  async registerProvider(entryId: string, provider: LLMProvider, bindingConsent: boolean): Promise<void> {
    const entry = this.configValue.entries.find((candidate) => candidate.id === entryId)
    if (!entry) throw new TypeError('modelPool: provider entry was not found')
    if (bindingConsent !== true) throw new Error('modelPool: explicit provider binding consent is required')
    if (this.registered.has(entryId) || this.ctx.llm.has(entry.provider)) throw new Error('modelPool: provider entry or alias is already registered')
    const info = provider?.egress
    if (!info || info.remote !== true || typeof info.host !== 'string' || !info.host.trim()) {
      throw new Error('modelPool: only explicitly configured remote cloud providers are allowed under D-117')
    }
    const host = info.host.toLowerCase()
    if (!entry.hostAllowlist.includes(host)) throw new Error('modelPool: provider host is not in the entry host allowlist')
    this.ctx.egress.assertAllowedHost(host)
    if (!await this.ctx.egress.hasConsent()) throw new Error('modelPool: project model-egress consent is required')
    const dispose = this.ctx.llm.register(entry.provider, provider, { consent: true })
    this.registered.set(entryId, { providerAlias: entry.provider, host, dispose })
  }

  isProviderRegistered(entryId: string): boolean {
    return this.registered.has(entryId)
  }

  unregisterProvider(entryId: string): boolean {
    const registered = this.registered.get(entryId)
    if (!registered) return false
    registered.dispose()
    this.registered.delete(entryId)
    return true
  }

  async routingEnvironment(): Promise<ModelPoolRoutingEnvironment> {
    await this.initialize()
    const egress = await this.ctx.egress.status()
    const projectConsented = egress.consented
    return {
      registeredProviders: new Set([...this.registered.values()].map((item) => item.providerAlias)),
      consentedEntryIds: new Set(projectConsented ? this.registered.keys() : []),
      projectAllowedHosts: new Set(egress.allowedHosts.map((host) => host.toLowerCase())),
      providerHostByEntryId: new Map([...this.registered.entries()].map(([id, item]) => [id, item.host])),
    }
  }

  private async completeFromLlm(
    request: CompletionRequest,
    signal: AbortSignal | undefined,
    completeDirect: (request: CompletionRequest) => Promise<CompletionResponse>,
  ): Promise<CompletionResponse> {
    if (!this.configValue.enabled) return completeDirect(request)
    const hints = request.routing ?? {}
    const estimatedInputTokens = Math.max(0, estimateRequestTokens(request, 1) - 1)
    const estimatedOutputTokens = request.maxTokens ?? 1_024
    const input: ModelRoutingInput = {
      taskCategory: hints.taskCategory ?? 'development',
      role: hints.role ?? 'executor',
      complexity: hints.complexity ?? 'medium',
      contextTokens: estimatedInputTokens,
      requiredCapabilities: request.tools?.length ? ['text', 'tool-calling'] : ['text'],
      risk: hints.risk ?? 'low',
      dataSensitivity: hints.dataSensitivity ?? 'internal',
      ...(hints.minimumTier ? { minimumTier: hints.minimumTier } : {}),
      ...(hints.maximumTier ? { maximumTier: hints.maximumTier } : {}),
      ...(hints.userTierOverride ? { userTierOverride: hints.userTierOverride } : {}),
    }
    const environment = await this.routingEnvironment()
    const result = await this.execute(input, environment, (entry) => completeDirect({
      ...request,
      provider: entry.provider,
      model: entry.model,
      maxTokens: request.maxTokens ?? entry.maxOutputTokens ?? estimatedOutputTokens,
    }), {
      sessionId: request.sessionId,
      ...(request.taskId ? { taskId: request.taskId } : {}),
      estimatedInputTokens,
      estimatedOutputTokens,
      ...(signal ? { signal } : {}),
      usageOf: (response) => (response as CompletionResponse).usage,
    })
    return result.value
  }

  async execute<T>(
    input: ModelRoutingInput,
    environment: ModelPoolRoutingEnvironment,
    attempt: (entry: ModelPoolEntryConfig, decision: ModelRouteDecision, signal?: AbortSignal) => Promise<T>,
    options: ModelPoolExecuteOptions & { usageOf?: (result: T) => ModelPoolUsage },
  ): Promise<ModelPoolAttemptRunResult<T>> {
    await this.initialize()
    return this.attemptRunnerValue.execute(input, environment, (entry, decision, signal) =>
      this.accounting.run(entry, input.role, { ...options, selectionReason: decision.reason }, () => attempt(entry, decision, signal), signal, options.usageOf),
    { signal: options.signal })
  }

  finishTask(taskId: string): Promise<void> { return this.accounting.clearTask(taskId) }

  route(input: ModelRoutingInput, environment: ModelPoolRoutingEnvironment) {
    return this.routerValue.route(input, environment)
  }

  getEntryHealth(entryId: string) { return this.state.get(entryId) }

  recordEntrySuccess(entryId: string, latencyMs: number) { return this.state.recordSuccess(entryId, latencyMs) }

  recordEntryFailure(entryId: string, failure: ModelPoolFailure) { return this.state.recordFailure(entryId, failure) }

  async resetEntry(entryId: string) {
    const health = this.state.reset(entryId)
    await this.persistence?.saveHealth(entryId, health)
    return health
  }

  get status(): Readonly<{
    enabled: boolean
    policyVersion: number
    defaultTier: ModelPoolConfig['defaultTier']
    minimumTier: ModelPoolConfig['minimumTier']
    maximumTier: ModelPoolConfig['maximumTier']
    configuredEntries: number
    enabledEntries: number
    registeredEntries: number
    failoverEnabled: boolean
    escalationEnabled: boolean
    maxFailovers: number
    maxEscalations: number
    maxWaitMs: number
    activeEntryId?: string
    lastSwitchAt?: string
    lastAttemptAt?: string
    lastAttempt?: Pick<ModelPoolAttempt, 'entryId' | 'tier' | 'role' | 'outcome' | 'reason' | 'selectionReason' | 'createdAt'>
    totalFailovers: number
    totalEscalations: number
    paused: boolean
  }> {
    return Object.freeze({
      enabled: this.configValue.enabled,
      policyVersion: this.configValue.policyVersion,
      defaultTier: this.configValue.defaultTier,
      minimumTier: this.configValue.minimumTier,
      maximumTier: this.configValue.maximumTier,
      configuredEntries: this.configValue.entries.length,
      enabledEntries: this.configValue.enabled ? this.configValue.entries.filter((entry) => entry.enabled).length : 0,
      registeredEntries: this.registered.size,
      failoverEnabled: this.configValue.failover.enabled,
      escalationEnabled: this.configValue.escalation.enabled,
      maxFailovers: this.configValue.maxFailovers,
      maxEscalations: this.configValue.maxEscalations,
      maxWaitMs: this.configValue.maxWaitMs,
      ...(this.lastActiveEntryId ? { activeEntryId: this.lastActiveEntryId } : {}),
      ...(this.lastSwitchAt ? { lastSwitchAt: this.lastSwitchAt } : {}),
      ...(this.lastAttemptAt ? { lastAttemptAt: this.lastAttemptAt } : {}),
      ...(this.lastAttempt ? { lastAttempt: Object.freeze({
        entryId: this.lastAttempt.entryId, tier: this.lastAttempt.tier, role: this.lastAttempt.role,
        outcome: this.lastAttempt.outcome, ...(this.lastAttempt.reason ? { reason: this.lastAttempt.reason } : {}),
        ...(this.lastAttempt.selectionReason ? { selectionReason: this.lastAttempt.selectionReason } : {}),
        createdAt: this.lastAttempt.createdAt,
      }) } : {}),
      totalFailovers: this.totalFailovers,
      totalEscalations: this.totalEscalations,
      paused: !this.configValue.enabled,
    })
  }
}

declare module 'cordis' {
  interface Context {
    modelPool: ModelPoolService
  }
}

export const name = 'bundle-model-pool'

export function apply(ctx: Context, config: unknown = DEFAULT_MODEL_POOL_CONFIG): void {
  ctx.plugin(ModelPoolService, config)
}

export * from './types.js'
export * from './state.js'
export * from './router.js'
export * from './attempt-runner.js'
export * from './accounting.js'
export * from './persistence.js'
export { DEFAULT_MODEL_POOL_CONFIG, ModelPoolConfigError, validateModelPoolConfig } from './config.js'
