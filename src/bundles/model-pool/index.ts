/** Disabled-by-default Cordis service exposing the validated model-pool registry. */
import { Service, type Context } from 'cordis'
import { DEFAULT_MODEL_POOL_CONFIG, validateModelPoolConfig } from './config.js'
import type { ModelPoolConfig, ModelPoolEntryConfig, ModelPoolFailure, ModelPoolRoutingEnvironment, ModelRouteDecision, ModelRoutingInput } from './types.js'
import { ModelPoolStateMachine } from './state.js'
import { ModelPoolRouter } from './router.js'
import { ModelPoolAttemptRunner, type ModelPoolAttemptRunResult } from './attempt-runner.js'
import { ModelPoolAccounting, type ModelPoolExecuteOptions, type ModelPoolUsage } from './accounting.js'

export class ModelPoolService extends Service {
  readonly config: ModelPoolConfig
  readonly state: ModelPoolStateMachine
  readonly router: ModelPoolRouter
  readonly attemptRunner: ModelPoolAttemptRunner
  readonly accounting: ModelPoolAccounting

  constructor(ctx: Context, config: unknown = DEFAULT_MODEL_POOL_CONFIG) {
    super(ctx, 'modelPool')
    this.config = validateModelPoolConfig(config)
    this.state = new ModelPoolStateMachine()
    for (const entry of this.config.entries) this.state.register(entry.id, this.config.enabled && entry.enabled)
    this.router = new ModelPoolRouter(this.config, this.state)
    this.attemptRunner = new ModelPoolAttemptRunner(this.config, this.router, this.state)
    this.accounting = new ModelPoolAccounting({
      onAttempt: async (attempt) => {
        if (!ctx.log?.append) throw new Error('modelPool: session log is required for provider attempt audit')
        await ctx.log.append(attempt.sessionId, 'model.pool.attempt', attempt, 'model-pool')
      },
    })
  }

  get enabled(): boolean {
    return this.config.enabled
  }

  get entries(): readonly ModelPoolEntryConfig[] {
    return this.config.entries
  }

  execute<T>(
    input: ModelRoutingInput,
    environment: ModelPoolRoutingEnvironment,
    attempt: (entry: ModelPoolEntryConfig, decision: ModelRouteDecision, signal?: AbortSignal) => Promise<T>,
    options: ModelPoolExecuteOptions & { usageOf?: (result: T) => ModelPoolUsage },
  ): Promise<ModelPoolAttemptRunResult<T>> {
    return this.attemptRunner.execute(input, environment, (entry, decision, signal) =>
      this.accounting.run(entry, input.role, options, () => attempt(entry, decision, signal), signal, options.usageOf),
    { signal: options.signal })
  }

  finishTask(taskId: string): void {
    this.accounting.clearTask(taskId)
  }

  route(input: ModelRoutingInput, environment: ModelPoolRoutingEnvironment) {
    return this.router.route(input, environment)
  }

  getEntryHealth(entryId: string) {
    return this.state.get(entryId)
  }

  recordEntrySuccess(entryId: string, latencyMs: number) {
    return this.state.recordSuccess(entryId, latencyMs)
  }

  recordEntryFailure(entryId: string, failure: ModelPoolFailure) {
    return this.state.recordFailure(entryId, failure)
  }

  resetEntry(entryId: string) {
    return this.state.reset(entryId)
  }

  get status(): Readonly<{
    enabled: boolean
    policyVersion: number
    defaultTier: ModelPoolConfig['defaultTier']
    minimumTier: ModelPoolConfig['minimumTier']
    maximumTier: ModelPoolConfig['maximumTier']
    configuredEntries: number
    enabledEntries: number
    failoverEnabled: boolean
    escalationEnabled: boolean
  }> {
    return Object.freeze({
      enabled: this.config.enabled,
      policyVersion: this.config.policyVersion,
      defaultTier: this.config.defaultTier,
      minimumTier: this.config.minimumTier,
      maximumTier: this.config.maximumTier,
      configuredEntries: this.config.entries.length,
      enabledEntries: this.config.enabled ? this.config.entries.filter((entry) => entry.enabled).length : 0,
      failoverEnabled: this.config.failover.enabled,
      escalationEnabled: this.config.escalation.enabled,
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
export { DEFAULT_MODEL_POOL_CONFIG, ModelPoolConfigError, validateModelPoolConfig } from './config.js'
