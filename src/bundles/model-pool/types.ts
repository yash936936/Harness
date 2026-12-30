/** Model-pool contracts for tiered model routing, specialization, and bounded attempts. */
export const MODEL_POOL_TIERS = ['small', 'medium', 'large'] as const
export type ModelPoolTier = typeof MODEL_POOL_TIERS[number]

export const MODEL_POOL_ROLES = ['planner', 'researcher', 'coder', 'reviewer', 'executor', 'monitor', 'summarizer'] as const
export type ModelPoolRole = typeof MODEL_POOL_ROLES[number]

export const MODEL_POOL_CAPABILITIES = [
  'text', 'tool-calling', 'json', 'structured-output', 'long-context', 'vision', 'coding', 'reasoning', 'research',
] as const
export type ModelPoolCapability = typeof MODEL_POOL_CAPABILITIES[number]

export const MODEL_POOL_TASK_CATEGORIES = [
  'routine', 'development', 'research', 'architecture', 'debugging', 'security-review', 'summarization', 'monitoring',
] as const
export type ModelPoolTaskCategory = typeof MODEL_POOL_TASK_CATEGORIES[number]

export type ModelPoolRisk = 'low' | 'medium' | 'high' | 'critical'
export const MODEL_POOL_DATA_CLASSES = ['public', 'internal', 'confidential'] as const
export type ModelPoolDataClass = typeof MODEL_POOL_DATA_CLASSES[number]

export interface ModelPoolEntryConfig {
  readonly id: string
  readonly label: string
  readonly provider: string
  readonly model: string
  readonly tier: ModelPoolTier
  readonly roles: readonly ModelPoolRole[]
  readonly capabilities: readonly ModelPoolCapability[]
  /** Data classes the entry is explicitly approved to process; restricted data is never sent remotely. */
  readonly dataClasses: readonly ModelPoolDataClass[]
  readonly priority: number
  readonly enabled: boolean
  /** Optional provider endpoint override. Must be HTTPS and present in hostAllowlist. */
  readonly baseUrl?: string
  /** Reference into the credential store. This is never a credential value. */
  readonly keyRef?: string
  readonly hostAllowlist: readonly string[]
  /** Runtime consent only. Static configuration may never grant this. */
  readonly bindingConsent: false
  readonly perMinute?: number
  readonly perDay?: number
  readonly maxConcurrent?: number
  readonly maxPending?: number
  readonly maxContextTokens?: number
  readonly maxOutputTokens?: number
  readonly maxTokensPerTask?: number
  readonly maxTokensPerDay?: number
  readonly maxCostUsdPerTask?: number
  readonly maxCostUsdPerDay?: number
  readonly inputCostUsdPerMillionTokens?: number
  readonly outputCostUsdPerMillionTokens?: number
}

export interface ModelPoolPersistenceConfig {
  readonly databasePath: string
  readonly projectId: string
  readonly reservationTtlMs?: number
}

export interface ModelPoolConfig {
  readonly enabled: boolean
  readonly policyVersion: number
  readonly defaultTier: ModelPoolTier
  readonly minimumTier: ModelPoolTier
  readonly maximumTier: ModelPoolTier
  readonly maxEscalations: number
  readonly maxFailovers: number
  readonly maxWaitMs: number
  readonly failover: { readonly enabled: boolean }
  readonly escalation: { readonly enabled: boolean }
  readonly persistence?: ModelPoolPersistenceConfig
  readonly entries: readonly ModelPoolEntryConfig[]
}

export interface ModelRoutingInput {
  readonly taskCategory: ModelPoolTaskCategory
  readonly role: ModelPoolRole
  readonly complexity: 'low' | 'medium' | 'high'
  readonly contextTokens: number
  readonly requiredCapabilities: readonly ModelPoolCapability[]
  readonly risk: ModelPoolRisk
  readonly dataSensitivity: ModelPoolDataClass | 'restricted'
  readonly budgetRemainingTokens?: number
  readonly maxLatencyMs?: number
  readonly userTierOverride?: ModelPoolTier
  readonly minimumTier?: ModelPoolTier
  readonly maximumTier?: ModelPoolTier
}

export interface ModelRouteDecision {
  readonly status: 'selected' | 'wait' | 'blocked' | 'no-candidate'
  readonly tier: ModelPoolTier
  readonly entryId?: string
  readonly reason: string
  readonly policyVersion: number
  readonly candidates: readonly string[]
  readonly retryAt?: string
}

export interface ModelPoolRoutingEnvironment {
  readonly registeredProviders: ReadonlySet<string>
  readonly consentedEntryIds: ReadonlySet<string>
  readonly projectAllowedHosts: ReadonlySet<string>
  readonly providerHostByEntryId: ReadonlyMap<string, string>
  readonly excludedEntryIds?: ReadonlySet<string>
}

export type ModelPoolFailureKind =
  | 'rate_limit' | 'server' | 'network' | 'timeout' | 'quota' | 'auth' | 'payment'
  | 'budget' | 'invalid_request' | 'config' | 'consent' | 'cancelled' | 'unknown'

export interface ModelPoolFailure {
  readonly kind: ModelPoolFailureKind
  readonly retryAfterMs?: number
  readonly quotaResetAt?: string | number
}

export interface ModelPoolEntryHealth {
  readonly state: 'ready' | 'cooling' | 'exhausted' | 'blocked' | 'disabled'
  readonly consecutiveFailures: number
  readonly lastFailureAt?: string
  readonly retryAt?: string
  readonly lastSuccessAt?: string
  readonly averageLatencyMs?: number
  readonly lastFailureKind?: ModelPoolFailureKind
}

export interface ModelPoolAttempt {
  readonly requestId: string
  readonly taskId?: string
  readonly sessionId: string
  readonly entryId: string
  readonly tier: ModelPoolTier
  readonly role: ModelPoolRole
  readonly outcome: 'success' | 'failure' | 'blocked' | 'cancelled'
  readonly reason?: string
  readonly selectionReason?: string
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly costUsd?: number
  readonly latencyMs: number
  readonly createdAt: string
}
