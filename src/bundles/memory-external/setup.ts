import { randomBytes } from 'node:crypto'
import type { CredentialStore } from '../app-core/credentials.js'
import type { EgressPolicy } from '../egress/index.js'
import type { ExternalMemoryAdapter } from './types.js'
import type { MemoryExternalService } from './index.js'
import { AGMRestAdapter } from './agm-rest.js'
import { MCPHttpAdapter } from './mcp-http.js'
import { ExternalMemorySQLiteStore, type ExternalMemoryStoredSettings } from './persistence.js'
import { ExternalMemoryError } from './types.js'

const TEST_TTL_MS = 5 * 60_000
const MAX_PENDING = 5

type TransportKind = 'agm-rest' | 'mcp-http'
interface TestInput {
  transport: TransportKind
  endpoint: string
  apiKey?: string
  searchTool?: string
  writeTool?: string
}
interface PendingTest { input: TestInput; testId: string; generation: number; createdAt: number; timer: ReturnType<typeof setTimeout> }

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function normalizeTest(value: unknown): TestInput {
  if (!record(value) || !['transport','endpoint','apiKey','searchTool','writeTool'].every((key) => key in value) ||
      Object.keys(value).some((key) => !['transport','endpoint','apiKey','searchTool','writeTool'].includes(key)) ||
      (value.transport !== 'agm-rest' && value.transport !== 'mcp-http') ||
      typeof value.endpoint !== 'string' || !value.endpoint.trim() || value.endpoint.length > 512 ||
      (value.apiKey !== undefined && typeof value.apiKey !== 'string') ||
      (value.searchTool !== undefined && typeof value.searchTool !== 'string') ||
      (value.writeTool !== undefined && typeof value.writeTool !== 'string')) {
    throw new TypeError('external memory test requires a loopback endpoint and supported transport')
  }
  if (value.transport === 'agm-rest' && (typeof value.apiKey !== 'string' || value.apiKey.length < 8 || value.apiKey.length > 4096)) {
    throw new TypeError('AGM REST requires an API key')
  }
  if (value.transport === 'mcp-http' &&
      (typeof value.searchTool !== 'string' || typeof value.writeTool !== 'string' ||
       !/^[A-Za-z0-9_.-]{1,64}$/.test(value.searchTool) || !/^[A-Za-z0-9_.-]{1,64}$/.test(value.writeTool) ||
       value.searchTool === value.writeTool)) {
    throw new TypeError('MCP HTTP requires distinct search and write tool mappings')
  }
  return {
    transport: value.transport, endpoint: value.endpoint,
    ...(typeof value.apiKey === 'string' && value.apiKey ? { apiKey: value.apiKey } : {}),
    ...(typeof value.searchTool === 'string' ? { searchTool: value.searchTool } : {}),
    ...(typeof value.writeTool === 'string' ? { writeTool: value.writeTool } : {}),
  }
}
function sanitizeError(error: unknown, secret?: string): string {
  let message = error instanceof Error ? error.message : 'external memory setup failed'
  if (secret) message = message.split(secret).join('[redacted]')
  return message.replace(/(?:sk|rk|or)-[A-Za-z0-9_-]{12,}/g, '[redacted]').slice(0, 200)
}

export class ExternalMemorySetupService {
  private readonly pending = new Map<string, PendingTest>()
  private generation = 0

  constructor(private readonly dependencies: {
    projectId: string
    credentials: CredentialStore
    store: ExternalMemorySQLiteStore
    memory: MemoryExternalService
    egress: Pick<EgressPolicy, 'registerSecret'>
    createId?: () => string
    now?: () => number
    createAdapter?: (input: { transport: TransportKind; endpoint: string; apiKey?: string; searchTool?: string; writeTool?: string }) => ExternalMemoryAdapter
  }) {}

  private now(): number { return (this.dependencies.now ?? Date.now)() }
  private createId(): string { return (this.dependencies.createId ?? (() => randomBytes(18).toString('base64url')))() }

  private adapter(input: TestInput): ExternalMemoryAdapter {
    if (this.dependencies.createAdapter) return this.dependencies.createAdapter(input)
    return input.transport === 'agm-rest'
      ? new AGMRestAdapter({ endpoint: input.endpoint, apiKey: input.apiKey! })
      : new MCPHttpAdapter({ endpoint: input.endpoint, searchTool: input.searchTool!, writeTool: input.writeTool!, ...(input.apiKey ? { apiKey: input.apiKey } : {}) })
  }

  async test(value: unknown): Promise<{ ok: true; testId: string; transport: TransportKind; endpoint: string; testedAt: string } | { ok: false; transport: TransportKind; endpoint: string; error: string }> {
    const input = normalizeTest(value)
    const generation = this.generation
    const adapter = this.adapter(input)
    try {
      const result = await adapter.health()
      if (generation !== this.generation) return { ok: false, transport: input.transport, endpoint: input.endpoint, error: 'setup changed during test; run a new test' }
      if (!result.ok) return { ok: false, transport: input.transport, endpoint: input.endpoint, error: result.detail ?? 'connection test failed' }
      this.prune()
      while (this.pending.size >= MAX_PENDING) {
        const oldest = this.pending.entries().next().value as [string, PendingTest] | undefined
        if (!oldest) break
        clearTimeout(oldest[1].timer)
        this.pending.delete(oldest[0])
      }
      const testId = this.createId()
      if (this.pending.has(testId)) throw new ExternalMemoryError('external memory setup: test ID collision')
      const timer = setTimeout(() => this.pending.delete(testId), TEST_TTL_MS)
      timer.unref?.()
      this.pending.set(testId, { input, testId, generation, createdAt: this.now(), timer })
      return { ok: true, testId, transport: input.transport, endpoint: input.endpoint, testedAt: new Date(this.now()).toISOString() }
    } catch (error) {
      return { ok: false, transport: input.transport, endpoint: input.endpoint, error: sanitizeError(error, input.apiKey) }
    } finally {
      await adapter.close?.().catch(() => {})
    }
  }

  async save(value: unknown): Promise<{ saved: true; transport: TransportKind; endpoint: string }> {
    if (!record(value) || Object.keys(value).length !== 1 || typeof value.testId !== 'string') throw new TypeError('external memory save requires a successful testId')
    this.prune()
    const pending = this.pending.get(value.testId)
    if (!pending || pending.generation !== this.generation) throw new ExternalMemoryError('external memory test expired or is unknown')
    const keyRef = `external-memory:${this.dependencies.projectId}:${this.createId()}`
    const settings: ExternalMemoryStoredSettings = {
      transport: pending.input.transport, endpoint: pending.input.endpoint, keyRef,
      ...(pending.input.searchTool ? { searchTool: pending.input.searchTool } : {}),
      ...(pending.input.writeTool ? { writeTool: pending.input.writeTool } : {}),
      enabled: false, consented: false, autoWriteSummaries: false,
      lastTestedAt: new Date(this.now()).toISOString(),
    }
    if (pending.input.apiKey) {
      await this.dependencies.credentials.set(keyRef, pending.input.apiKey)
      this.dependencies.egress.registerSecret('external-memory-api-key', pending.input.apiKey)
    }
    try { await this.dependencies.store.save(settings) }
    catch (error) {
      if (pending.input.apiKey) await this.dependencies.credentials.delete(keyRef).catch(() => {})
      throw error
    }
    clearTimeout(pending.timer)
    this.pending.delete(value.testId)
    this.dependencies.memory.configure({ enabled: false, consented: false, autoWriteSummaries: false })
    return { saved: true, transport: settings.transport, endpoint: settings.endpoint }
  }

  async grantConsent(value: unknown): Promise<{ granted: true }> {
    if (!record(value) || Object.keys(value).length !== 1 || value.confirm !== true) throw new TypeError('external memory consent requires explicit confirmation')
    const current = await this.requireSettings()
    await this.dependencies.store.save({ ...current, consented: true, enabled: false, autoWriteSummaries: false })
    await this.configure()
    return { granted: true }
  }

  async revokeConsent(value: unknown): Promise<{ revoked: true }> {
    if (!record(value) || Object.keys(value).length !== 1 || value.confirm !== true) throw new TypeError('external memory consent revocation requires explicit confirmation')
    this.generation++
    const current = await this.requireSettings()
    await this.dependencies.store.save({ ...current, consented: false, enabled: false, autoWriteSummaries: false })
    await this.configure()
    return { revoked: true }
  }

  async setEnabled(value: unknown): Promise<{ enabled: boolean }> {
    if (!record(value) || Object.keys(value).length !== 1 || typeof value.enabled !== 'boolean') throw new TypeError('external memory enabled must be boolean')
    const current = await this.requireSettings()
    if (value.enabled && !current.consented) throw new ExternalMemoryError('external memory consent is required before enabling')
    await this.dependencies.store.save({ ...current, enabled: value.enabled, autoWriteSummaries: value.enabled ? current.autoWriteSummaries : false })
    await this.configure()
    return { enabled: value.enabled }
  }

  async setAutoWrite(value: unknown): Promise<{ autoWriteSummaries: boolean }> {
    if (!record(value) || Object.keys(value).length !== 1 || typeof value.enabled !== 'boolean') throw new TypeError('external memory auto-write setting must be boolean')
    const current = await this.requireSettings()
    if (value.enabled && (!current.enabled || !current.consented)) throw new ExternalMemoryError('external memory must be enabled with consent before automatic writes')
    await this.dependencies.store.save({ ...current, autoWriteSummaries: value.enabled })
    await this.configure()
    return { autoWriteSummaries: value.enabled }
  }

  async remove(value: unknown): Promise<{ removed: true }> {
    if (!record(value) || Object.keys(value).length !== 1 || value.confirm !== true) throw new TypeError('external memory removal requires explicit confirmation')
    this.generation++
    const current = await this.dependencies.store.get()
    if (current) await this.dependencies.credentials.delete(current.keyRef).catch(() => {})
    await this.dependencies.store.delete()
    this.dependencies.memory.configure({ enabled: false, consented: false, autoWriteSummaries: false })
    this.clearPending()
    return { removed: true }
  }

  async loadAndConfigure(): Promise<void> { await this.configure() }

  async status() {
    const settings = await this.dependencies.store.get()
    const secret = settings ? await this.dependencies.credentials.get(settings.keyRef) : undefined
    return Object.freeze({
      configured: !!settings,
      transport: settings?.transport ?? null,
      endpoint: settings?.endpoint ?? null,
      searchTool: settings?.searchTool ?? null,
      writeTool: settings?.writeTool ?? null,
      apiKeyStored: !!secret,
      enabled: settings?.enabled === true,
      consented: settings?.consented === true,
      autoWriteSummaries: settings?.autoWriteSummaries === true,
      lastTestedAt: settings?.lastTestedAt ?? null,
    })
  }

  clearPending(): void {
    for (const pending of this.pending.values()) clearTimeout(pending.timer)
    this.pending.clear()
  }

  private async requireSettings(): Promise<ExternalMemoryStoredSettings> {
    const settings = await this.dependencies.store.get()
    if (!settings) throw new ExternalMemoryError('external memory is not configured')
    return settings
  }

  private async configure(): Promise<void> {
    const settings = await this.dependencies.store.get()
    if (!settings || !settings.enabled || !settings.consented) {
      this.dependencies.memory.configure({ enabled: false, consented: settings?.consented === true, autoWriteSummaries: false })
      return
    }
    const apiKey = await this.dependencies.credentials.get(settings.keyRef)
    if (apiKey) this.dependencies.egress.registerSecret('external-memory-api-key', apiKey)
    if (settings.transport === 'agm-rest' && !apiKey) {
      this.dependencies.memory.configure({ enabled: false, consented: false, autoWriteSummaries: false })
      throw new ExternalMemoryError('external memory credential is missing; test and save the endpoint again')
    }
    const input: TestInput = {
      transport: settings.transport, endpoint: settings.endpoint,
      ...(apiKey ? { apiKey } : {}),
      ...(settings.searchTool ? { searchTool: settings.searchTool } : {}),
      ...(settings.writeTool ? { writeTool: settings.writeTool } : {}),
    }
    this.dependencies.memory.configure({
      enabled: true, consented: true, autoWriteSummaries: settings.autoWriteSummaries,
      adapter: this.adapter(input),
    })
  }

  private prune(): void {
    const now = this.now()
    for (const [id, pending] of this.pending) {
      if (now - pending.createdAt > TEST_TTL_MS) {
        clearTimeout(pending.timer)
        this.pending.delete(id)
      }
    }
  }
}
