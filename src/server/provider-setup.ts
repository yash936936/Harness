import { randomBytes } from 'node:crypto'
import type { CredentialStore } from '../bundles/app-core/credentials.js'
import { testProviderConnection, type ProviderConnectionResult } from '../bundles/app-core/provider-connection.js'
import type { EgressPolicy } from '../bundles/egress/index.js'
import { OpenAICompatibleProvider, type LLMProvider, type ProviderRequest } from '../bundles/model-adapter/index.js'
import type { ProviderSetupAudit, ProviderSetupAuditAction, ProviderSetupAuditEvent } from './provider-setup-audit.js'

export const PROVIDER_SETUP_KEY = 'provider-setup:openai-compatible'
export function providerSetupStorageKey(projectId: string): string {
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(projectId)) throw new TypeError('provider setup requires a valid project identity')
  return `${PROVIDER_SETUP_KEY}:${projectId}`
}
export const PROVIDER_SETUP_TTL_MS = 5 * 60_000
export const PROVIDER_SETUP_MAX_PENDING = 5

export const SUPPORTED_REMOTE_PROVIDERS = {
  openai: { label: 'OpenAI', host: 'api.openai.com', baseUrl: 'https://api.openai.com/v1' },
  openrouter: { label: 'OpenRouter', host: 'openrouter.ai', baseUrl: 'https://openrouter.ai/api/v1' },
} as const

export type SupportedRemoteProvider = keyof typeof SUPPORTED_REMOTE_PROVIDERS

export interface ProviderSetupConfig {
  version: 1
  provider: SupportedRemoteProvider
  baseUrl: string
  host: string
  model: string
  apiKey: string
  bindingConsent: boolean
  lastTestedAt?: string
  lastTestLatencyMs?: number
}

export interface ProviderTestResponse {
  ok: boolean
  provider: SupportedRemoteProvider
  host: string
  model: string
  testId?: string
  latencyMs?: number
  error?: { kind: string; message: string }
}

export interface ProviderSetupStatus {
  stored: boolean
  saved: boolean
  active: boolean
  registered: boolean
  provider?: SupportedRemoteProvider
  host?: string
  model?: string
  bindingConsent: boolean
  projectConsent: boolean
  allowedHosts: string[]
  activeRemoteProviders: string[]
  lastTestedAt?: string
  lastTestLatencyMs?: number
  restartRequired: boolean
}

interface PendingTest {
  readonly id: string
  readonly config: Omit<ProviderSetupConfig, 'version' | 'apiKey' | 'bindingConsent' | 'lastTestedAt' | 'lastTestLatencyMs'>
  readonly apiKey: string
  readonly result: ProviderConnectionResult
  readonly createdAt: number
  readonly expiryTimer: ReturnType<typeof setTimeout>
}

export interface ProviderSetupDependencies {
  readonly credentials: CredentialStore
  readonly storageKey?: string
  readonly egress: Pick<EgressPolicy, 'grantConsent' | 'revokeConsent' | 'registerSecret' | 'status'>
  readonly now?: () => number
  readonly createProvider?: (config: ProviderSetupConfig) => LLMProvider
  readonly testConnection?: (provider: LLMProvider, options: { acknowledgeRemote: true; timeoutMs: number }) => Promise<ProviderConnectionResult>
  readonly createId?: () => string
  readonly audit?: ProviderSetupAudit
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value)
  return keys.length === expected.length && expected.every((key) => Object.hasOwn(value, key))
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key))
}

function normalizeTestInput(value: unknown): { provider: SupportedRemoteProvider; model: string; apiKey: string } | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['provider', 'model', 'apiKey', 'acknowledgeRemote']) || (value.provider !== 'openai' && value.provider !== 'openrouter') || value.acknowledgeRemote !== true ||
      typeof value.model !== 'string' || typeof value.apiKey !== 'string') return undefined
  const model = value.model.trim()
  const apiKey = value.apiKey
  if (!model || model.length > 200 || /[\u0000-\u001f\u007f]/.test(model)) return undefined
  if (apiKey.length < 8 || apiKey.length > 4096 || apiKey.trim() !== apiKey || /[\u0000-\u001f\u007f]/.test(apiKey)) return undefined
  return { provider: value.provider, model, apiKey }
}

export function validateProviderTestBody(value: unknown): boolean {
  return normalizeTestInput(value) !== undefined
}

export function validateProviderSaveBody(value: unknown): boolean {
  return isRecord(value) && hasExactKeys(value, ['testId', 'bindingConsent', 'projectConsent']) && typeof value.testId === 'string' && value.testId.length >= 24 && value.testId.length <= 64 &&
    value.bindingConsent === true && value.projectConsent === true
}

export function validateProviderConfirmationBody(value: unknown): boolean {
  return isRecord(value) && hasExactKeys(value, ['confirm']) && value.confirm === true
}

function sanitizeProviderError(error: { kind: string; message: string }, apiKey: string): { kind: string; message: string } {
  const message = error.message.slice(0, 8_192).split(apiKey).join('[redacted]').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 512)
  return { kind: error.kind.slice(0, 40), message }
}

function parseStoredConfig(value: unknown): ProviderSetupConfig | undefined {
  if (!isRecord(value) || !hasOnlyKeys(value, ['version', 'provider', 'baseUrl', 'host', 'model', 'apiKey', 'bindingConsent', 'lastTestedAt', 'lastTestLatencyMs']) || value.version !== 1 || (value.provider !== 'openai' && value.provider !== 'openrouter') ||
      typeof value.model !== 'string' || typeof value.apiKey !== 'string' || typeof value.bindingConsent !== 'boolean') return undefined
  const endpoint = SUPPORTED_REMOTE_PROVIDERS[value.provider]
  if (value.baseUrl !== endpoint.baseUrl || value.host !== endpoint.host || !value.model.trim() ||
      value.model.length > 200 || /[\u0000-\u001f\u007f]/.test(value.model) || value.apiKey.length < 8 || value.apiKey.length > 4096 || value.apiKey.trim() !== value.apiKey || /[\u0000-\u001f\u007f]/.test(value.apiKey)) return undefined
  if (value.lastTestedAt !== undefined && typeof value.lastTestedAt !== 'string') return undefined
  if (value.lastTestLatencyMs !== undefined && (typeof value.lastTestLatencyMs !== 'number' || !Number.isFinite(value.lastTestLatencyMs) || value.lastTestLatencyMs < 0)) return undefined
  return {
    version: 1,
    provider: value.provider,
    baseUrl: endpoint.baseUrl,
    host: endpoint.host,
    model: value.model,
    apiKey: value.apiKey,
    bindingConsent: value.bindingConsent,
    ...(typeof value.lastTestedAt === 'string' ? { lastTestedAt: value.lastTestedAt } : {}),
    ...(typeof value.lastTestLatencyMs === 'number' ? { lastTestLatencyMs: value.lastTestLatencyMs } : {}),
  }
}

export async function loadSavedProviderConfig(credentials: CredentialStore, storageKey = PROVIDER_SETUP_KEY): Promise<ProviderSetupConfig | undefined> {
  const raw = await credentials.get(storageKey)
  if (!raw) return undefined
  let parsed: unknown
  try { parsed = JSON.parse(raw) as unknown } catch { return undefined }
  const config = parseStoredConfig(parsed)
  return config?.bindingConsent ? config : undefined
}

/** Setup-only provider flow. It never activates a provider in the running profile. */
export class ProviderSetupService {
  private readonly pending = new Map<string, PendingTest>()
  private readonly saving = new Set<string>()
  private generation = 0
  private deletionGeneration = 0
  private readonly now: () => number
  private readonly createId: () => string
  private readonly storageKey: string
  private readonly createProvider: (config: ProviderSetupConfig) => LLMProvider
  private readonly testConnection: (provider: LLMProvider, options: { acknowledgeRemote: true; timeoutMs: number }) => Promise<ProviderConnectionResult>

  constructor(private readonly dependencies: ProviderSetupDependencies) {
    this.now = dependencies.now ?? Date.now
    this.storageKey = dependencies.storageKey ?? PROVIDER_SETUP_KEY
    this.createId = dependencies.createId ?? (() => randomBytes(24).toString('base64url'))
    this.createProvider = dependencies.createProvider ?? ((config) => new OpenAICompatibleProvider({
      name: config.provider,
      baseUrl: config.baseUrl,
      model: config.model,
      apiKey: config.apiKey,
    }))
    this.testConnection = dependencies.testConnection ?? ((provider, options) => testProviderConnection(provider, options))
  }

  async test(value: unknown): Promise<ProviderTestResponse> {
    const generation = this.generation
    const input = normalizeTestInput(value)
    if (!input) throw new TypeError('provider test requires a supported provider, model, API key, and explicit remote-test acknowledgement')
    const endpoint = SUPPORTED_REMOTE_PROVIDERS[input.provider]
    const config: ProviderSetupConfig = {
      version: 1,
      provider: input.provider,
      baseUrl: endpoint.baseUrl,
      host: endpoint.host,
      model: input.model,
      apiKey: input.apiKey,
      bindingConsent: false,
    }
    const provider = this.createProvider(config)
    // The one-off setup probe intentionally omits listModels to keep response size and network work bounded.
    const probe: LLMProvider = {
      egress: provider.egress,
      complete: (request: ProviderRequest, signal?: AbortSignal) => provider.complete(request, signal),
    }
    const auditMetadata = { provider: input.provider, host: endpoint.host }
    await this.recordAudit('test', 'started', auditMetadata)
    let result: ProviderConnectionResult
    try {
      result = await this.testConnection(probe, { acknowledgeRemote: true, timeoutMs: 20_000 })
    } catch (error) {
      await this.recordAudit('test', 'failed', auditMetadata, 'provider-error').catch(() => {})
      throw error
    }
    if (generation !== this.generation) {
      await this.recordAudit('test', 'failed', auditMetadata, 'cancelled')
      return { ok: false, provider: input.provider, host: endpoint.host, model: input.model, error: { kind: 'cancelled', message: 'consent changed while the connection test was running; run a new test' } }
    }
    if (!result.ok) {
      await this.recordAudit('test', 'failed', auditMetadata, 'provider-error')
      return {
        ok: false,
        provider: input.provider,
        host: endpoint.host,
        model: input.model,
        ...(typeof result.latencyMs === 'number' && Number.isFinite(result.latencyMs) && result.latencyMs >= 0 ? { latencyMs: result.latencyMs } : {}),
        ...(result.error ? { error: sanitizeProviderError(result.error, input.apiKey) } : {}),
      }
    }

    this.pruneExpired()
    while (this.pending.size >= PROVIDER_SETUP_MAX_PENDING) {
      const oldest = this.pending.entries().next().value as [string, PendingTest] | undefined
      if (!oldest) break
      clearTimeout(oldest[1].expiryTimer)
      this.pending.delete(oldest[0])
    }
    const testId = this.createId()
    if (this.pending.has(testId)) throw new Error('provider test ID collision; retry the connection test')
    const expiryTimer = setTimeout(() => this.pending.delete(testId), PROVIDER_SETUP_TTL_MS)
    expiryTimer.unref?.()
    this.pending.set(testId, {
      id: testId,
      config: { provider: input.provider, baseUrl: endpoint.baseUrl, host: endpoint.host, model: input.model },
      apiKey: input.apiKey,
      result,
      createdAt: this.now(),
      expiryTimer,
    })
    try {
      await this.recordAudit('test', 'succeeded', auditMetadata)
    } catch (error) {
      const created = this.pending.get(testId)
      if (created) clearTimeout(created.expiryTimer)
      this.pending.delete(testId)
      throw error
    }
    return {
      ok: true,
      provider: input.provider,
      host: endpoint.host,
      model: input.model,
      testId,
      ...(typeof result.latencyMs === 'number' && Number.isFinite(result.latencyMs) && result.latencyMs >= 0 ? { latencyMs: result.latencyMs } : {}),
    }
  }

  async save(value: unknown, activeRemoteProviders: readonly string[] = []): Promise<{ saved: true; provider: SupportedRemoteProvider; host: string; model: string; restartRequired: true }> {
    if (!validateProviderSaveBody(value)) throw new TypeError('provider save requires a successful test ID and both separate consent flags')
    const generation = this.generation
    const deletionGeneration = this.deletionGeneration
    const assertCurrent = () => { if (generation !== this.generation) throw new Error('provider save was cancelled by a consent change; retry') }
    if (activeRemoteProviders.some((name) => Object.hasOwn(SUPPORTED_REMOTE_PROVIDERS, name))) throw new Error('a supported remote provider is already registered; delete or revoke it and restart Harness UI before saving another remote provider')
    const existingRaw = await this.dependencies.credentials.get(this.storageKey)
    assertCurrent()
    if (existingRaw) {
      let existing: ProviderSetupConfig | undefined
      try { existing = parseStoredConfig(JSON.parse(existingRaw) as unknown) } catch { /* invalid saved state requires explicit deletion */ }
      if (!existing || existing.bindingConsent) throw new Error('a provider setup is already saved; renew consent or explicitly delete it before replacing the credential')
    }
    const testId = (value as { testId: string }).testId
    this.pruneExpired()
    const pending = this.pending.get(testId)
    if (!pending) throw new Error('provider test has expired or is unknown; test the provider again')
    if (this.saving.has(testId)) throw new Error('provider test is already being saved; wait for the current save to finish')
    if (this.saving.size > 0) throw new Error('another provider save is already in progress; wait for it to finish')
    const auditMetadata = { provider: pending.config.provider, host: pending.config.host }
    await this.recordAudit('save', 'started', auditMetadata)
    const config: ProviderSetupConfig = {
      ...pending.config,
      version: 1,
      apiKey: pending.apiKey,
      bindingConsent: false,
      lastTestedAt: new Date(this.now()).toISOString(),
      ...(typeof pending.result.latencyMs === 'number' && Number.isFinite(pending.result.latencyMs) && pending.result.latencyMs >= 0 ? { lastTestLatencyMs: pending.result.latencyMs } : {}),
    }
    this.saving.add(testId)

    let credentialWriteAttempted = false
    try {
      credentialWriteAttempted = true
      await this.dependencies.credentials.set(this.storageKey, JSON.stringify(config))
      assertCurrent()
      await this.dependencies.egress.grantConsent()
      assertCurrent()
      await this.dependencies.credentials.set(this.storageKey, JSON.stringify({ ...config, bindingConsent: true }))
      assertCurrent()
      await this.recordAudit('save', 'succeeded', auditMetadata)
    } catch (error) {
      // A partial save must never leave project model egress enabled without a durable provider binding.
      await this.dependencies.egress.revokeConsent().catch(() => {})
      if (deletionGeneration !== this.deletionGeneration) {
        await this.dependencies.credentials.delete(this.storageKey).catch(() => {})
      } else if (credentialWriteAttempted) {
        await this.dependencies.credentials.set(this.storageKey, JSON.stringify(config)).catch(() => {})
        if (deletionGeneration !== this.deletionGeneration) await this.dependencies.credentials.delete(this.storageKey).catch(() => {})
      }
      this.saving.delete(testId)
      await this.recordAudit('save', 'failed', auditMetadata, 'storage-error').catch(() => {})
      throw error
    }
    this.saving.delete(testId)
    this.dependencies.egress.registerSecret('provider-setup-key', pending.apiKey)
    this.generation++
    this.clearPending()
    return { saved: true, provider: config.provider, host: config.host, model: config.model, restartRequired: true }
  }

  async status(activeRemoteProviders: readonly string[]): Promise<ProviderSetupStatus> {
    const raw = await this.dependencies.credentials.get(this.storageKey)
    let config: ProviderSetupConfig | undefined
    if (raw) {
      try { config = parseStoredConfig(JSON.parse(raw) as unknown) } catch { /* invalid saved state stays inactive */ }
    }
    const egress = await this.dependencies.egress.status()
    const registered = config ? activeRemoteProviders.includes(config.provider) : activeRemoteProviders.length > 0
    const active = registered && config?.bindingConsent === true && egress.consented && !!config && egress.allowedHosts.includes(config.host)
    return {
      stored: !!raw,
      saved: !!config,
      active,
      registered,
      ...(config ? { provider: config.provider, host: config.host, model: config.model } : {}),
      bindingConsent: config?.bindingConsent === true,
      projectConsent: egress.consented,
      allowedHosts: egress.allowedHosts.slice(0, 32),
      activeRemoteProviders: activeRemoteProviders.slice(0, 2),
      ...(config?.lastTestedAt ? { lastTestedAt: config.lastTestedAt } : {}),
      ...(typeof config?.lastTestLatencyMs === 'number' ? { lastTestLatencyMs: config.lastTestLatencyMs } : {}),
      restartRequired: registered !== (config?.bindingConsent === true),
    }
  }

  async grantProjectConsent(): Promise<void> {
    const generation = this.generation
    const raw = await this.dependencies.credentials.get(this.storageKey)
    let config: ProviderSetupConfig | undefined
    if (raw) {
      try { config = parseStoredConfig(JSON.parse(raw) as unknown) } catch { /* invalid saved state remains inactive */ }
    }
    if (generation !== this.generation) throw new Error('project consent renewal was cancelled by a consent change; retry')
    if (!config?.bindingConsent) throw new Error('provider binding consent is required before project model-egress consent can be granted')
    const egress = await this.dependencies.egress.status()
    if (generation !== this.generation) throw new Error('project consent renewal was cancelled by a consent change; retry')
    if (!egress.allowedHosts.includes(config.host)) throw new Error('provider host is not on the active project model-egress allowlist; restart Harness UI after saving the provider')
    const auditMetadata = { provider: config.provider, host: config.host }
    await this.recordAudit('project-consent-grant', 'started', auditMetadata)
    try {
      await this.dependencies.egress.grantConsent()
      if (generation !== this.generation) {
        await this.dependencies.egress.revokeConsent().catch(() => {})
        throw new Error('project consent renewal was cancelled by a consent change; retry')
      }
      this.dependencies.egress.registerSecret('provider-setup-key', config.apiKey)
      await this.recordAudit('project-consent-grant', 'succeeded', auditMetadata)
    } catch (error) {
      await this.dependencies.egress.revokeConsent().catch(() => {})
      await this.recordAudit('project-consent-grant', 'failed', auditMetadata, 'consent-error').catch(() => {})
      throw error
    }
  }

  async revokeProjectConsent(): Promise<void> {
    this.generation++
    this.clearPending()
    let auditFailed = false
    await this.recordAudit('project-consent-revoke', 'started').catch(() => { auditFailed = true })
    try {
      await this.dependencies.egress.revokeConsent()
    } catch (error) {
      await this.recordAudit('project-consent-revoke', 'failed', {}, 'consent-error').catch(() => {})
      throw error
    }
    await this.recordAudit('project-consent-revoke', 'succeeded').catch(() => { auditFailed = true })
    if (auditFailed) throw new Error('project model egress was revoked, but the provider setup audit log could not record the complete outcome')
  }

  async revokeBindingConsent(): Promise<void> {
    this.generation++
    this.clearPending()
    let auditFailed = false
    await this.recordAudit('binding-consent-revoke', 'started').catch(() => { auditFailed = true })
    try {
      await this.dependencies.egress.revokeConsent()
      const raw = await this.dependencies.credentials.get(this.storageKey)
      if (raw) {
        let config: ProviderSetupConfig | undefined
        try { config = parseStoredConfig(JSON.parse(raw) as unknown) } catch { /* invalid saved state remains inactive */ }
        if (config) await this.dependencies.credentials.set(this.storageKey, JSON.stringify({ ...config, bindingConsent: false }))
      }
    } catch (error) {
      await this.recordAudit('binding-consent-revoke', 'failed', {}, 'storage-error').catch(() => {})
      throw error
    }
    await this.recordAudit('binding-consent-revoke', 'succeeded').catch(() => { auditFailed = true })
    if (auditFailed) throw new Error('provider binding consent was revoked, but the provider setup audit log could not record the complete outcome')
  }

  async deleteProvider(): Promise<void> {
    this.generation++
    this.deletionGeneration++
    this.clearPending()
    let auditFailed = false
    await this.recordAudit('delete', 'started').catch(() => { auditFailed = true })
    try {
      await this.dependencies.egress.revokeConsent()
      await this.dependencies.credentials.delete(this.storageKey)
    } catch (error) {
      await this.recordAudit('delete', 'failed', {}, 'storage-error').catch(() => {})
      throw error
    }
    await this.recordAudit('delete', 'succeeded').catch(() => { auditFailed = true })
    if (auditFailed) throw new Error('provider credentials were deleted and egress revoked, but the provider setup audit log could not record the complete outcome')
  }

  private async recordAudit(action: ProviderSetupAuditAction, phase: ProviderSetupAuditEvent['phase'], metadata: Pick<ProviderSetupAuditEvent, 'provider' | 'host'> = {}, reason?: ProviderSetupAuditEvent['reason']): Promise<void> {
    await this.dependencies.audit?.append({ action, phase, ...metadata, ...(reason ? { reason } : {}) })
  }

  private clearPending(): void {
    for (const pending of this.pending.values()) clearTimeout(pending.expiryTimer)
    this.pending.clear()
  }

  private pruneExpired(): void {
    const cutoff = this.now() - PROVIDER_SETUP_TTL_MS
    for (const [id, pending] of this.pending) {
      if (pending.createdAt < cutoff) {
        clearTimeout(pending.expiryTimer)
        this.pending.delete(id)
      }
    }
  }
}
