/** Multi-provider setup, per-entry consent, credential references and runtime registration. */
import { randomBytes } from 'node:crypto'
import type { CredentialStore } from '../bundles/app-core/credentials.js'
import { testProviderConnection, type ProviderConnectionResult } from '../bundles/app-core/provider-connection.js'
import type { EgressPolicy } from '../bundles/egress/index.js'
import type { LLMProvider } from '../bundles/model-adapter/index.js'
import { OpenAICompatibleProvider } from '../bundles/model-adapter/index.js'
import type { ModelPoolEntryConfig } from '../bundles/model-pool/types.js'
import type { ModelPoolEntryHealth } from '../bundles/model-pool/types.js'
import { validateModelPoolConfig } from '../bundles/model-pool/config.js'
import type { ModelPoolService } from '../bundles/model-pool/index.js'
import type { ModelPoolPersistedSettings, ModelPoolSQLiteStore, ModelPoolStoredProviderEntry } from '../bundles/model-pool/persistence.js'
import type { ProviderSetupAudit, ProviderSetupAuditAction, ProviderSetupAuditEvent } from './provider-setup-audit.js'
import { loadSavedProviderConfig, providerSetupStorageKey, SUPPORTED_REMOTE_PROVIDERS, type SupportedRemoteProvider } from './provider-setup.js'

/** One-time, idempotent migration from the former single-provider credential record. */
export async function migrateLegacyProviderSetup(
  credentials: CredentialStore,
  persistence: ModelPoolSQLiteStore,
  projectId: string,
): Promise<readonly ModelPoolStoredProviderEntry[]> {
  const current = await persistence.listProviderEntries()
  if (current.length) return current
  const legacyKey = providerSetupStorageKey(projectId)
  const legacy = await loadSavedProviderConfig(credentials, legacyKey)
  if (!legacy) return current
  const id = `legacy-${legacy.provider}`
  const keyRef = `model-pool:${projectId}:provider:${id}`
  const alias = `pool-${id}`
  const normalized = validateModelPoolConfig({
    enabled: false,
    entries: [{
      id, label: `Legacy ${SUPPORTED_REMOTE_PROVIDERS[legacy.provider].label} provider`,
      provider: alias, model: legacy.model, tier: 'medium', roles: ['coder','executor'],
      capabilities: ['text','tool-calling'], dataClasses: ['public','internal'],
      priority: 50, enabled: true, baseUrl: legacy.baseUrl, keyRef,
      hostAllowlist: [legacy.host], bindingConsent: false, perMinute: 30, maxConcurrent: 1, maxPending: 8,
    }],
  }).entries[0]!
  const saved: ModelPoolStoredProviderEntry = Object.freeze({
    ...normalized, baseUrl: legacy.baseUrl, keyRef,
    providerKind: legacy.provider, host: legacy.host, bindingConsent: legacy.bindingConsent,
    hostConsented: true,
    ...(legacy.lastTestedAt ? { lastTestedAt: legacy.lastTestedAt } : {}),
    ...(legacy.lastTestLatencyMs !== undefined ? { lastTestLatencyMs: legacy.lastTestLatencyMs } : {}),
  })
  await credentials.set(keyRef, legacy.apiKey)
  try {
    await persistence.saveProviderEntry(saved)
    await credentials.delete(legacyKey)
  } catch (error) {
    await persistence.deleteProviderEntry(id).catch(() => {})
    await credentials.delete(keyRef).catch(() => {})
    throw error
  }
  return Object.freeze([saved])
}

export const MODEL_POOL_PROVIDER_TEST_TTL_MS = 5 * 60_000
export const MODEL_POOL_PROVIDER_MAX_PENDING = 5

export interface ModelPoolProviderSetupDependencies {
  readonly projectId: string
  readonly credentials: CredentialStore
  readonly persistence: ModelPoolSQLiteStore
  readonly modelPool: ModelPoolService
  readonly egress: Pick<EgressPolicy, 'grantConsent' | 'revokeConsent' | 'hasConsent' | 'isAllowedHost' | 'addAllowedHost' | 'removeAllowedHost' | 'registerSecret' | 'status'>
  readonly audit?: ProviderSetupAudit
  readonly now?: () => number
  readonly createId?: () => string
  readonly createProvider?: (config: { name: string; baseUrl: string; model: string; apiKey: string }) => LLMProvider
  readonly testConnection?: (provider: LLMProvider, options: { acknowledgeRemote: true; timeoutMs: number }) => Promise<ProviderConnectionResult>
}

export interface ModelPoolProviderTestResponse {
  readonly ok: boolean
  readonly provider: SupportedRemoteProvider
  readonly entryId: string
  readonly host: string
  readonly model: string
  readonly tier: 'small' | 'medium' | 'large'
  readonly testId?: string
  readonly latencyMs?: number
  readonly error?: { kind: string; message: string }
}

interface PendingPoolTest {
  readonly id: string
  readonly providerKind: SupportedRemoteProvider
  readonly entry: ModelPoolEntryConfig
  readonly apiKey: string
  readonly result: ProviderConnectionResult
  readonly createdAt: number
  readonly expiryTimer: ReturnType<typeof setTimeout>
}

const TEST_KEYS = [
  'id','label','provider','model','apiKey','tier','roles','capabilities','dataClasses','priority',
  'perMinute','perDay','maxConcurrent','maxPending','maxContextTokens','maxOutputTokens',
  'maxTokensPerTask','maxTokensPerDay','maxCostUsdPerTask','maxCostUsdPerDay',
  'inputCostUsdPerMillionTokens','outputCostUsdPerMillionTokens','acknowledgeRemote',
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,57}$/.test(value)
}

function safeError(error: { kind: string; message: string }, apiKey: string): { kind: string; message: string } {
  let message = typeof error.message === 'string' ? error.message : 'provider connection failed'
  if (apiKey) message = message.split(apiKey).join('[redacted]')
  message = message.replace(/(?:sk|rk|or)-[A-Za-z0-9_-]{12,}/g, '[redacted]').slice(0, 240)
  return { kind: String(error.kind).slice(0, 40), message }
}

export function toConfigEntry(entry: ModelPoolStoredProviderEntry): ModelPoolEntryConfig {
  const { providerKind: _providerKind, host: _host, bindingConsent: _bindingConsent, hostConsented: _hostConsented,
    lastTestedAt: _lastTestedAt, lastTestLatencyMs: _lastTestLatencyMs, ...config } = entry
  return validateModelPoolConfig({ enabled: false, entries: [{
    ...config,
    roles: entry.roles as ModelPoolEntryConfig['roles'],
    capabilities: entry.capabilities as ModelPoolEntryConfig['capabilities'],
    dataClasses: entry.dataClasses as ModelPoolEntryConfig['dataClasses'],
    bindingConsent: false,
  }] }).entries[0]!
}

function publicEntry(entry: ModelPoolStoredProviderEntry, registered: boolean, health: ModelPoolEntryHealth) {
  return Object.freeze({
    id: entry.id, label: entry.label, provider: entry.providerKind, model: entry.model, host: entry.host,
    tier: entry.tier, roles: entry.roles, capabilities: entry.capabilities, dataClasses: entry.dataClasses,
    priority: entry.priority, enabled: entry.enabled, bindingConsent: entry.bindingConsent,
    hostConsented: entry.hostConsented, registered, health, lastTestedAt: entry.lastTestedAt,
    lastTestLatencyMs: entry.lastTestLatencyMs,
    limits: Object.freeze({
      perMinute: entry.perMinute, perDay: entry.perDay, maxConcurrent: entry.maxConcurrent, maxPending: entry.maxPending,
      maxContextTokens: entry.maxContextTokens, maxOutputTokens: entry.maxOutputTokens,
      maxTokensPerTask: entry.maxTokensPerTask, maxTokensPerDay: entry.maxTokensPerDay,
      maxCostUsdPerTask: entry.maxCostUsdPerTask, maxCostUsdPerDay: entry.maxCostUsdPerDay,
    }),
  })
}

export class ModelPoolProviderSetupService {
  private readonly pending = new Map<string, PendingPoolTest>()
  private readonly now: () => number
  private readonly createId: () => string
  private readonly createProvider: NonNullable<ModelPoolProviderSetupDependencies['createProvider']>
  private readonly testConnection: NonNullable<ModelPoolProviderSetupDependencies['testConnection']>
  private generation = 0
  private saving = false

  constructor(private readonly dependencies: ModelPoolProviderSetupDependencies) {
    this.now = dependencies.now ?? Date.now
    this.createId = dependencies.createId ?? (() => randomBytes(24).toString('base64url'))
    this.createProvider = dependencies.createProvider ?? ((config) => new OpenAICompatibleProvider(config))
    this.testConnection = dependencies.testConnection ?? ((provider, options) => testProviderConnection(provider, options))
  }

  async test(value: unknown): Promise<ModelPoolProviderTestResponse> {
    const generation = this.generation
    const input = this.normalizeTest(value)
    const endpoint = SUPPORTED_REMOTE_PROVIDERS[input.provider]
    const alias = `pool-${input.id}`
    const keyRef = this.credentialKey(input.id)
    const rawEntry = {
      id: input.id, label: input.label, provider: alias, model: input.model, tier: input.tier,
      roles: input.roles, capabilities: input.capabilities, dataClasses: input.dataClasses,
      priority: input.priority, enabled: false, baseUrl: endpoint.baseUrl, keyRef,
      hostAllowlist: [endpoint.host], bindingConsent: false,
      ...input.limits,
    }
    const entry = validateModelPoolConfig({ enabled: false, entries: [rawEntry] }).entries[0]!
    const provider = this.createProvider({ name: alias, baseUrl: endpoint.baseUrl, model: input.model, apiKey: input.apiKey })
    const probe: LLMProvider = { egress: provider.egress, complete: (request, signal) => provider.complete(request, signal) }
    await this.recordAudit('test', 'started', input.provider, endpoint.host)
    let result: ProviderConnectionResult
    try {
      result = await this.testConnection(probe, { acknowledgeRemote: true, timeoutMs: 20_000 })
    } catch (error) {
      await this.recordAudit('test', 'failed', input.provider, endpoint.host, 'provider-error').catch(() => {})
      throw error
    }
    if (generation !== this.generation) {
      await this.recordAudit('test', 'failed', input.provider, endpoint.host, 'cancelled')
      return { ok: false, provider: input.provider, entryId: input.id, host: endpoint.host, model: input.model, tier: input.tier, error: { kind: 'cancelled', message: 'provider setup changed during the test; run a new test' } }
    }
    if (!result.ok) {
      await this.recordAudit('test', 'failed', input.provider, endpoint.host, 'provider-error')
      return {
        ok: false, provider: input.provider, entryId: input.id, host: endpoint.host, model: input.model, tier: input.tier,
        ...(result.latencyMs !== undefined ? { latencyMs: result.latencyMs } : {}),
        ...(result.error ? { error: safeError(result.error, input.apiKey) } : {}),
      }
    }
    this.pruneExpired()
    while (this.pending.size >= MODEL_POOL_PROVIDER_MAX_PENDING) {
      const oldest = this.pending.entries().next().value as [string, PendingPoolTest] | undefined
      if (!oldest) break
      clearTimeout(oldest[1].expiryTimer)
      this.pending.delete(oldest[0])
    }
    const testId = this.createId()
    if (this.pending.has(testId)) throw new Error('modelPool: provider test ID collision; retry')
    const expiryTimer = setTimeout(() => this.pending.delete(testId), MODEL_POOL_PROVIDER_TEST_TTL_MS)
    expiryTimer.unref?.()
    this.pending.set(testId, {
      id: testId, providerKind: input.provider, entry, apiKey: input.apiKey, result, createdAt: this.now(), expiryTimer,
    })
    await this.recordAudit('test', 'succeeded', input.provider, endpoint.host)
    return {
      ok: true, provider: input.provider, entryId: input.id, host: endpoint.host, model: input.model,
      tier: input.tier, testId,
      ...(result.latencyMs !== undefined ? { latencyMs: result.latencyMs } : {}),
    }
  }

  async save(value: unknown): Promise<{ saved: true; entryId: string; host: string; model: string; tier: string; registered: true }> {
    if (!isRecord(value) || Object.keys(value).length !== 4 ||
        !Object.hasOwn(value, 'testId') || value.bindingConsent !== true ||
        value.projectHostConsent !== true || value.projectConsent !== true ||
        typeof value.testId !== 'string' || !value.testId) {
      throw new TypeError('modelPool: save requires a successful test and separate provider-binding and project-host consent')
    }
    if (this.saving) throw new Error('modelPool: another provider save is already in progress')
    this.pruneExpired()
    const pending = this.pending.get(value.testId)
    if (!pending) throw new Error('modelPool: provider test expired or unknown; test again')
    if (this.dependencies.persistence.listProviderEntries && (await this.dependencies.persistence.listProviderEntries()).some((entry) => entry.id === pending.entry.id)) {
      throw new Error('modelPool: provider entry ID already exists')
    }
    this.saving = true
    const host = pending.entry.hostAllowlist[0]!
    const keyRef = pending.entry.keyRef!
    const alreadyConsented = await this.dependencies.egress.hasConsent()
    const hostAlreadyAllowed = this.dependencies.egress.isAllowedHost(host)
    let credentialSaved = false
    let metadataSaved = false
    let entryAdded = false
    let providerRegistered = false
    try {
      await this.recordAudit('save', 'started', pending.providerKind, host)
      if (!hostAlreadyAllowed) this.dependencies.egress.addAllowedHost(host, true)
      if (!alreadyConsented) await this.dependencies.egress.grantConsent()
      await this.dependencies.credentials.set(keyRef, pending.apiKey)
      credentialSaved = true
      const saved: ModelPoolStoredProviderEntry = Object.freeze({
        ...pending.entry,
        baseUrl: pending.entry.baseUrl!,
        keyRef,
        providerKind: pending.providerKind,
        host,
        bindingConsent: true,
        hostConsented: true,
        lastTestedAt: new Date(this.now()).toISOString(),
        ...(pending.result.latencyMs !== undefined ? { lastTestLatencyMs: pending.result.latencyMs } : {}),
      })
      await this.dependencies.persistence.saveProviderEntry(saved)
      metadataSaved = true
      await this.dependencies.modelPool.addEntry(pending.entry)
      entryAdded = true
      this.dependencies.egress.registerSecret(keyRef, pending.apiKey)
      const provider = this.createProvider({ name: pending.entry.provider, baseUrl: pending.entry.baseUrl!, model: pending.entry.model, apiKey: pending.apiKey })
      await this.dependencies.modelPool.registerProvider(pending.entry.id, provider, true)
      providerRegistered = true
      await this.recordAudit('save', 'succeeded', pending.providerKind, host)
      clearTimeout(pending.expiryTimer)
      this.pending.delete(pending.id)
      return { saved: true, entryId: pending.entry.id, host, model: pending.entry.model, tier: pending.entry.tier, registered: true }
    } catch (error) {
      if (providerRegistered) this.dependencies.modelPool.unregisterProvider(pending.entry.id)
      if (entryAdded) await this.dependencies.modelPool.removeEntry(pending.entry.id).catch(() => {})
      if (metadataSaved) await this.dependencies.persistence.deleteProviderEntry(pending.entry.id).catch(() => {})
      if (credentialSaved) await this.dependencies.credentials.delete(keyRef).catch(() => {})
      if (!hostAlreadyAllowed) this.dependencies.egress.removeAllowedHost(host)
      if (!alreadyConsented) await this.dependencies.egress.revokeConsent().catch(() => {})
      await this.recordAudit('save', 'failed', pending.providerKind, host, 'storage-error').catch(() => {})
      throw error
    } finally {
      this.saving = false
    }
  }

  async loadAndRegister(): Promise<void> {
    const entries = await this.dependencies.persistence.listProviderEntries()
    const projectConsent = await this.dependencies.egress.hasConsent()
    for (const saved of entries) {
      const entry = toConfigEntry(saved)
      if (!this.dependencies.modelPool.entries.some((candidate) => candidate.id === entry.id)) {
        await this.dependencies.modelPool.addEntry(entry)
      }
      if (!saved.bindingConsent || !saved.hostConsented || !projectConsent || !this.dependencies.egress.isAllowedHost(saved.host)) continue
      const apiKey = await this.dependencies.credentials.get(saved.keyRef)
      if (!apiKey) continue
      this.dependencies.egress.registerSecret(saved.keyRef, apiKey)
      const provider = this.createProvider({ name: saved.provider, baseUrl: saved.baseUrl, model: saved.model, apiKey })
      await this.dependencies.modelPool.registerProvider(saved.id, provider, true)
    }
  }

  async list(): Promise<Readonly<{
    status: ModelPoolService['status']
    entries: readonly ReturnType<typeof publicEntry>[]
    settings?: ModelPoolPersistedSettings
    projectConsent: boolean
    allowedHosts: readonly string[]
  }>> {
    const entries = await this.dependencies.persistence.listProviderEntries()
    const [settings, projectConsent, egress] = await Promise.all([
      this.dependencies.persistence.getSettings(), this.dependencies.egress.hasConsent(), this.dependencies.egress.status(),
    ])
    return Object.freeze({
      status: this.dependencies.modelPool.status,
      entries: Object.freeze(entries.map((entry) => publicEntry(entry, this.dependencies.modelPool.isProviderRegistered(entry.id), this.dependencies.modelPool.state.get(entry.id)))),
      ...(settings ? { settings } : {}),
      projectConsent,
      allowedHosts: Object.freeze(egress.allowedHosts),
    })
  }

  async updateEntry(entryId: string, value: unknown): Promise<void> {
    if (!isRecord(value) || Object.keys(value).some((key) => !['tier','roles','capabilities','dataClasses','priority','enabled','perMinute','perDay','maxConcurrent','maxPending','maxContextTokens','maxOutputTokens','maxTokensPerTask','maxTokensPerDay','maxCostUsdPerTask','maxCostUsdPerDay','inputCostUsdPerMillionTokens','outputCostUsdPerMillionTokens'].includes(key))) {
      throw new TypeError('modelPool: entry update contains unsupported fields')
    }
    const entries = await this.dependencies.persistence.listProviderEntries()
    const current = entries.find((entry) => entry.id === entryId)
    if (!current) throw new Error('modelPool: provider entry not found')
    const updated = { ...current, ...value }
    const configUpdates = Object.fromEntries(Object.entries(value)) as Partial<Omit<ModelPoolEntryConfig, 'id' | 'bindingConsent'>>
    await this.dependencies.modelPool.updateEntry(entryId, configUpdates)
    await this.dependencies.persistence.saveProviderEntry(updated as ModelPoolStoredProviderEntry)
    if (updated.enabled && updated.bindingConsent && updated.hostConsented && await this.dependencies.egress.hasConsent() &&
        this.dependencies.egress.isAllowedHost(updated.host) && !this.dependencies.modelPool.isProviderRegistered(entryId)) {
      const apiKey = await this.dependencies.credentials.get(updated.keyRef)
      if (!apiKey) throw new Error('modelPool: saved provider credential is missing')
      this.dependencies.egress.registerSecret(updated.keyRef, apiKey)
      await this.dependencies.modelPool.registerProvider(entryId, this.createProvider({
        name: updated.provider, baseUrl: updated.baseUrl, model: updated.model, apiKey,
      }), true)
    }
  }

  async updateSettings(value: unknown): Promise<void> {
    if (!isRecord(value) || Object.keys(value).length !== 10) throw new TypeError('modelPool: settings payload is invalid')
    const settings = value as unknown as ModelPoolPersistedSettings
    await this.dependencies.modelPool.updateSettings(settings)
  }

  async grantBindingConsent(entryId: string): Promise<void> {
    const entries = await this.dependencies.persistence.listProviderEntries()
    const current = entries.find((entry) => entry.id === entryId)
    if (!current) throw new Error('modelPool: provider entry not found')
    if (!current.hostConsented || !this.dependencies.egress.isAllowedHost(current.host) ||
        !await this.dependencies.egress.hasConsent()) {
      throw new Error('modelPool: project host and egress consent are required before binding consent')
    }
    const apiKey = await this.dependencies.credentials.get(current.keyRef)
    if (!apiKey) throw new Error('modelPool: saved provider credential is missing')
    this.dependencies.egress.registerSecret(current.keyRef, apiKey)
    const provider = this.createProvider({ name: current.provider, baseUrl: current.baseUrl, model: current.model, apiKey })
    await this.dependencies.persistence.saveProviderEntry({ ...current, bindingConsent: true })
    try {
      await this.dependencies.modelPool.registerProvider(entryId, provider, true)
      await this.recordAudit('binding-consent-grant', 'succeeded', current.providerKind, current.host)
    } catch (error) {
      this.dependencies.modelPool.unregisterProvider(entryId)
      await this.dependencies.persistence.saveProviderEntry({ ...current, bindingConsent: false }).catch(() => {})
      throw error
    }
  }

  async grantHostConsent(host: string): Promise<void> {
    const normalized = host.toLowerCase()
    const entries = await this.dependencies.persistence.listProviderEntries()
    const affected = entries.filter((entry) => entry.host === normalized)
    if (!affected.length) throw new Error('modelPool: no provider entries use that host')
    const alreadyAllowed = this.dependencies.egress.isAllowedHost(normalized)
    if (!alreadyAllowed) this.dependencies.egress.addAllowedHost(normalized, true)
    const updated: ModelPoolStoredProviderEntry[] = []
    try {
      for (const entry of affected) {
        const next = { ...entry, hostConsented: true }
        await this.dependencies.persistence.saveProviderEntry(next)
        updated.push(next)
      }
      if (await this.dependencies.egress.hasConsent()) {
        for (const entry of updated) {
          if (!entry.bindingConsent || this.dependencies.modelPool.isProviderRegistered(entry.id)) continue
          const apiKey = await this.dependencies.credentials.get(entry.keyRef)
          if (!apiKey) continue
          this.dependencies.egress.registerSecret(entry.keyRef, apiKey)
          await this.dependencies.modelPool.registerProvider(entry.id, this.createProvider({
            name: entry.provider, baseUrl: entry.baseUrl, model: entry.model, apiKey,
          }), true)
        }
      }
      await this.recordAudit('host-consent-grant', 'succeeded', affected[0]!.providerKind, normalized)
    } catch (error) {
      for (const entry of updated) {
        this.dependencies.modelPool.unregisterProvider(entry.id)
        await this.dependencies.persistence.saveProviderEntry({ ...entry, hostConsented: false }).catch(() => {})
      }
      if (!alreadyAllowed) this.dependencies.egress.removeAllowedHost(normalized)
      throw error
    }
    await this.recordAudit('host-consent-grant', 'succeeded', affected[0]!.providerKind, normalized)
  }

  async revokeBindingConsent(entryId: string): Promise<void> {
    const entries = await this.dependencies.persistence.listProviderEntries()
    const current = entries.find((entry) => entry.id === entryId)
    if (!current) throw new Error('modelPool: provider entry not found')
    this.dependencies.modelPool.unregisterProvider(entryId)
    await this.dependencies.persistence.saveProviderEntry({ ...current, bindingConsent: false })
    await this.recordAudit('binding-consent-revoke', 'succeeded', current.providerKind, current.host)
  }

  async revokeHostConsent(host: string): Promise<void> {
    const normalized = host.toLowerCase()
    const entries = await this.dependencies.persistence.listProviderEntries()
    const affected = entries.filter((entry) => entry.host === normalized)
    if (!affected.length) throw new Error('modelPool: no provider entries use that host')
    for (const entry of affected) {
      this.dependencies.modelPool.unregisterProvider(entry.id)
      await this.dependencies.persistence.saveProviderEntry({ ...entry, hostConsented: false })
    }
    this.dependencies.egress.removeAllowedHost(normalized)
    await this.recordAudit('project-consent-revoke', 'succeeded', affected[0]!.providerKind, normalized)
  }

  async revokeProjectConsent(): Promise<void> {
    this.clearPending()
    await this.dependencies.egress.revokeConsent()
    const entries = await this.dependencies.persistence.listProviderEntries()
    for (const entry of entries) this.dependencies.modelPool.unregisterProvider(entry.id)
    await this.recordAudit('project-consent-revoke', 'succeeded')
  }

  async grantProjectConsent(): Promise<void> {
    const alreadyConsented = await this.dependencies.egress.hasConsent()
    if (!alreadyConsented) await this.dependencies.egress.grantConsent()
    const entries = await this.dependencies.persistence.listProviderEntries()
    const registered: string[] = []
    try {
      for (const entry of entries) {
        if (entry.bindingConsent && entry.hostConsented && this.dependencies.egress.isAllowedHost(entry.host) &&
            !this.dependencies.modelPool.isProviderRegistered(entry.id)) {
          const key = await this.dependencies.credentials.get(entry.keyRef)
          if (!key) continue
          this.dependencies.egress.registerSecret(entry.keyRef, key)
          await this.dependencies.modelPool.registerProvider(entry.id, this.createProvider({
            name: entry.provider, baseUrl: entry.baseUrl, model: entry.model, apiKey: key,
          }), true)
          registered.push(entry.id)
        }
      }
      await this.recordAudit('project-consent-grant', 'succeeded')
    } catch (error) {
      for (const entryId of registered) this.dependencies.modelPool.unregisterProvider(entryId)
      if (!alreadyConsented) await this.dependencies.egress.revokeConsent().catch(() => {})
      throw error
    }
  }

  async deleteEntry(entryId: string): Promise<void> {
    const entries = await this.dependencies.persistence.listProviderEntries()
    const current = entries.find((entry) => entry.id === entryId)
    if (!current) return
    this.dependencies.modelPool.unregisterProvider(entryId)
    await this.dependencies.modelPool.removeEntry(entryId)
    await this.dependencies.persistence.deleteProviderEntry(entryId)
    await this.dependencies.credentials.delete(current.keyRef)
    await this.recordAudit('delete', 'succeeded', current.providerKind, current.host)
  }

  clearPending(): void {
    this.generation++
    for (const pending of this.pending.values()) clearTimeout(pending.expiryTimer)
    this.pending.clear()
  }

  private normalizeTest(value: unknown): {
    id: string; label: string; provider: SupportedRemoteProvider; model: string; apiKey: string;
    tier: 'small'|'medium'|'large'; roles: string[]; capabilities: string[]; dataClasses: string[]; priority: number;
    limits: Record<string, number>
  } {
    if (!isRecord(value) || Object.keys(value).some((key) => !(TEST_KEYS as readonly string[]).includes(key))) throw new TypeError('modelPool: provider test payload contains unsupported fields')
    if (!validId(value.id) || (value.provider !== 'openai' && value.provider !== 'openrouter') ||
        typeof value.model !== 'string' || !value.model.trim() || value.model.length > 128 ||
        typeof value.apiKey !== 'string' || value.apiKey.length < 8 || value.apiKey.length > 4096 ||
        value.acknowledgeRemote !== true) {
      throw new TypeError('modelPool: provider test requires an entry ID, supported provider, model, key and remote-test acknowledgement')
    }
    const tier = value.tier ?? 'medium'
    const roles = value.roles ?? ['executor']
    const capabilities = value.capabilities ?? ['text']
    const dataClasses = value.dataClasses ?? ['public','internal']
    const priority = value.priority ?? 50
    if (!['small','medium','large'].includes(String(tier)) || !Array.isArray(roles) || !Array.isArray(capabilities) ||
        !Array.isArray(dataClasses) || !Number.isSafeInteger(priority) || Number(priority) < 0 || Number(priority) > 10_000) {
      throw new TypeError('modelPool: provider tier, roles, capabilities, data classes or priority are invalid')
    }
    const limits: Record<string, number> = {}
    for (const key of TEST_KEYS) {
      if (key in value && ['perMinute','perDay','maxConcurrent','maxPending','maxContextTokens','maxOutputTokens','maxTokensPerTask','maxTokensPerDay','maxCostUsdPerTask','maxCostUsdPerDay','inputCostUsdPerMillionTokens','outputCostUsdPerMillionTokens'].includes(key)) {
        const item = value[key]
        if (typeof item !== 'number' || !Number.isFinite(item) || item < 0) throw new TypeError(`modelPool: ${key} must be a non-negative finite number`)
        limits[key] = item
      }
    }
    return {
      id: value.id, label: typeof value.label === 'string' && value.label.trim() ? value.label.slice(0,80) : `${value.provider} ${tier} model`,
      provider: value.provider, model: value.model.trim(), apiKey: value.apiKey,
      tier: tier as 'small'|'medium'|'large', roles: roles as string[], capabilities: capabilities as string[],
      dataClasses: dataClasses as string[], priority: Number(priority), limits,
    }
  }

  private credentialKey(entryId: string): string {
    return `model-pool:${this.dependencies.projectId}:provider:${entryId}`
  }

  private pruneExpired(): void {
    const now = this.now()
    for (const [id, pending] of this.pending) {
      if (pending.createdAt + MODEL_POOL_PROVIDER_TEST_TTL_MS <= now) {
        clearTimeout(pending.expiryTimer)
        this.pending.delete(id)
      }
    }
  }

  private async recordAudit(
    action: ProviderSetupAuditAction,
    phase: 'started'|'succeeded'|'failed',
    provider?: SupportedRemoteProvider,
    host?: string,
    reason?: ProviderSetupAuditEvent['reason'],
  ): Promise<void> {
    if (!this.dependencies.audit) return
    await this.dependencies.audit.append({
      action, phase,
      ...(provider ? { provider } : {}),
      ...(host ? { host } : {}),
      ...(reason ? { reason } : {}),
    })
  }
}
