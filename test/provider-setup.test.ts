import { describe, expect, it, vi } from 'vitest'
import type { CredentialStore } from '../src/bundles/app-core/credentials.js'
import type { EgressPolicy } from '../src/bundles/egress/index.js'
import type { LLMProvider } from '../src/bundles/model-adapter/index.js'
import type { ProviderConnectionResult } from '../src/bundles/app-core/provider-connection.js'
import {
  loadSavedProviderConfig,
  ProviderSetupService,
  PROVIDER_SETUP_KEY,
  PROVIDER_SETUP_TTL_MS,
  providerSetupStorageKey,
  validateProviderConfirmationBody,
  validateProviderSaveBody,
  validateProviderTestBody,
} from '../src/server/provider-setup.js'
import type { ProviderSetupAudit, ProviderSetupAuditEvent } from '../src/server/provider-setup-audit.js'

function setup(overrides: { now?: () => number; testOk?: boolean; errorMessage?: string; storageKey?: string; audit?: ProviderSetupAudit } = {}) {
  const values = new Map<string, string>()
  let consented = false
  const credentials: CredentialStore = {
    get: async (key) => values.get(key),
    set: async (key, value) => { values.set(key, value) },
    delete: async (key) => { values.delete(key) },
  }
  const egress = {
    registerSecret: vi.fn(),
    grantConsent: vi.fn(async () => {
      consented = true
      return { projectId: 'demo', consented, decidedAt: new Date(1_000).toISOString() }
    }),
    revokeConsent: vi.fn(async () => {
      consented = false
      return { projectId: 'demo', consented, decidedAt: new Date(2_000).toISOString() }
    }),
    status: vi.fn(async () => ({
      projectId: 'demo',
      consented,
      allowedHosts: ['api.openai.com'],
    })),
  } as unknown as EgressPolicy
  const provider: LLMProvider = {
    egress: { host: 'api.openai.com', remote: true },
    complete: async () => ({ model: 'gpt-test', text: 'ok', content: [{ type: 'text', text: 'ok' }], toolCalls: [], stopReason: 'end_turn', usage: { inputTokens: 1, outputTokens: 1 } }),
  }
  const service = new ProviderSetupService({
    credentials,
    ...(overrides.storageKey ? { storageKey: overrides.storageKey } : {}),
    egress,
    ...(overrides.now ? { now: overrides.now } : {}),
    ...(overrides.audit ? { audit: overrides.audit } : {}),
    createId: () => 't'.repeat(32),
    createProvider: () => provider,
    testConnection: async (_provider, options) => {
      expect(options.acknowledgeRemote).toBe(true)
      return overrides.testOk === false
        ? { ok: false, error: { kind: 'auth', message: overrides.errorMessage ?? 'provider rejected the credential' } }
        : { ok: true, latencyMs: 14, model: 'gpt-test' }
    },
  })
  return { service, credentials, egress, values, provider }
}

describe('ProviderSetupService', () => {
  it('records provider test, save, consent, revoke, and delete outcomes without secret values', async () => {
    const events: ProviderSetupAuditEvent[] = []
    const audit: ProviderSetupAudit = { append: async (event) => { events.push(event) } }
    const { service } = setup({ audit })
    const tested = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    await service.save({ testId: tested.testId, bindingConsent: true, projectConsent: true })
    await service.revokeProjectConsent()
    await service.grantProjectConsent()
    await service.revokeBindingConsent()
    await service.deleteProvider()
    expect(events.map(({ action, phase }) => `${action}:${phase}`)).toEqual([
      'test:started', 'test:succeeded',
      'save:started', 'save:succeeded',
      'project-consent-revoke:started', 'project-consent-revoke:succeeded',
      'project-consent-grant:started', 'project-consent-grant:succeeded',
      'binding-consent-revoke:started', 'binding-consent-revoke:succeeded',
      'delete:started', 'delete:succeeded',
    ])
    expect(JSON.stringify(events)).not.toContain('secret-key-value')
  })

  it('records failed one-off provider tests without recording provider error text', async () => {
    const events: ProviderSetupAuditEvent[] = []
    const audit: ProviderSetupAudit = { append: async (event) => { events.push(event) } }
    const { service } = setup({ audit, testOk: false, errorMessage: 'provider rejected secret-key-value' })
    const result = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    expect(result.ok).toBe(false)
    expect(events.map((event) => event.phase)).toEqual(['started', 'failed'])
    expect(JSON.stringify(events)).not.toContain('secret-key-value')
    expect(JSON.stringify(events)).not.toContain('provider rejected')
  })
  it('requires a supported provider and explicit one-off remote acknowledgement', async () => {
    expect(validateProviderTestBody({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })).toBe(true)
    expect(validateProviderTestBody({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: false })).toBe(false)
    expect(validateProviderTestBody({ provider: 'custom', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })).toBe(false)
    expect(validateProviderTestBody({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true, unexpected: true })).toBe(false)
    expect(validateProviderSaveBody({ testId: 't'.repeat(32), bindingConsent: true, projectConsent: true })).toBe(true)
    expect(validateProviderSaveBody({ testId: 't'.repeat(32), bindingConsent: true, projectConsent: false })).toBe(false)
    expect(validateProviderSaveBody({ testId: 't'.repeat(32), bindingConsent: true, projectConsent: true, apiKey: 'unexpected' })).toBe(false)
    expect(validateProviderConfirmationBody({ confirm: true })).toBe(true)
    expect(validateProviderConfirmationBody({ confirm: true, force: true })).toBe(false)
    expect(validateProviderSaveBody({ testId: 't'.repeat(32), bindingConsent: true, projectConsent: true, unexpected: true })).toBe(false)
  })

  it('tests first, then saves credentials only after both separate consent flags', async () => {
    const { service, credentials, egress, values } = setup()
    const tested = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    expect(tested).toMatchObject({ ok: true, provider: 'openai', host: 'api.openai.com', model: 'gpt-4.1', testId: 't'.repeat(32), latencyMs: 14 })
    expect(JSON.stringify(tested)).not.toContain('secret-key-value')
    expect(values.has(PROVIDER_SETUP_KEY)).toBe(false)

    await expect(service.save({ testId: tested.testId, bindingConsent: false, projectConsent: true })).rejects.toThrow(/both separate consent flags/)
    const saved = await service.save({ testId: tested.testId, bindingConsent: true, projectConsent: true })
    expect(saved).toMatchObject({ saved: true, provider: 'openai', host: 'api.openai.com', restartRequired: true })
    expect(egress.grantConsent).toHaveBeenCalledTimes(1)
    expect(egress.registerSecret).toHaveBeenCalled()
    const stored = JSON.parse((await credentials.get(PROVIDER_SETUP_KEY))!)
    expect(stored).toMatchObject({ provider: 'openai', model: 'gpt-4.1', bindingConsent: true })
    expect(stored.apiKey).toBe('secret-key-value')
    await expect(loadSavedProviderConfig(credentials)).resolves.toMatchObject({ provider: 'openai', apiKey: 'secret-key-value' })
    const status = await service.status(['openai'])
    expect(status).toMatchObject({ saved: true, registered: true, active: true, bindingConsent: true, projectConsent: true, restartRequired: false })
  })

  it('isolates provider credentials and binding consent by project identity', async () => {
    const projectA = providerSetupStorageKey('project-a')
    const projectB = providerSetupStorageKey('project-b')
    const { service, credentials } = setup({ storageKey: projectA })
    const tested = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    await service.save({ testId: tested.testId, bindingConsent: true, projectConsent: true })
    await expect(loadSavedProviderConfig(credentials, projectA)).resolves.toMatchObject({ provider: 'openai' })
    await expect(loadSavedProviderConfig(credentials, projectB)).resolves.toBeUndefined()
  })
  it('refuses to overwrite a saved provider before explicit deletion', async () => {
    const { service } = setup()
    const first = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    await service.save({ testId: first.testId, bindingConsent: true, projectConsent: true })
    const second = await service.test({ provider: 'openrouter', model: 'openai/gpt-4.1', apiKey: 'another-secret-key', acknowledgeRemote: true })
    await expect(service.save({ testId: second.testId, bindingConsent: true, projectConsent: true })).rejects.toThrow(/already saved/)
  })
  it('allows local providers but refuses replacing a registered remote provider', async () => {
    const local = setup()
    const localTest = await local.service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    await expect(local.service.save({ testId: localTest.testId, bindingConsent: true, projectConsent: true }, ['ollama'])).resolves.toMatchObject({ saved: true })
    const remote = setup()
    const remoteTest = await remote.service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    await expect(remote.service.save({ testId: remoteTest.testId, bindingConsent: true, projectConsent: true }, ['openai'])).rejects.toThrow(/already registered/)
  })
  it('redacts a maximum-length API key before truncating provider errors', async () => {
    const apiKey = 'k'.repeat(4_096)
    const { service } = setup({ testOk: false, errorMessage: `prefix:${apiKey}:suffix` })
    const result = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey, acknowledgeRemote: true })
    expect(result.ok).toBe(false)
    expect(result.error?.message).toContain('[redacted]')
    expect(result.error?.message).not.toContain('k'.repeat(20))
  })
  it('does not persist a failed connection test', async () => {
    const { service, values, egress } = setup({ testOk: false })
    const tested = await service.test({ provider: 'openrouter', model: 'openai/gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    expect(tested).toMatchObject({ ok: false, provider: 'openrouter', error: { kind: 'auth' } })
    expect(values.has(PROVIDER_SETUP_KEY)).toBe(false)
    expect(egress.registerSecret).not.toHaveBeenCalled()
  })

  it('redacts the submitted key from failed connection diagnostics', async () => {
    const { service } = setup({ testOk: false, errorMessage: 'provider echoed secret-key-value in an error' })
    const tested = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    expect(JSON.stringify(tested)).not.toContain('secret-key-value')
    expect(tested.error?.message).toContain('[redacted]')
  })
  it('rejects control characters in persisted provider model and API key', async () => {
    const { credentials } = setup()
    const base = { version: 1, provider: 'openai', baseUrl: 'https://api.openai.com/v1', host: 'api.openai.com', model: 'gpt-4.1', apiKey: 'secret-key-value', bindingConsent: true }
    await credentials.set(PROVIDER_SETUP_KEY, JSON.stringify({ ...base, model: 'gpt-4.1\u0001' }))
    await expect(loadSavedProviderConfig(credentials)).resolves.toBeUndefined()
    await credentials.set(PROVIDER_SETUP_KEY, JSON.stringify({ ...base, apiKey: 'secret-key\u0001value' }))
    await expect(loadSavedProviderConfig(credentials)).resolves.toBeUndefined()
    await credentials.set(PROVIDER_SETUP_KEY, JSON.stringify({ ...base, unexpected: 'ignored' }))
    await expect(loadSavedProviderConfig(credentials)).resolves.toBeUndefined()
  })
  it('expires pending tests and never loads a binding without binding consent', async () => {
    let now = 10_000
    const { service, credentials } = setup({ now: () => now })
    const tested = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    now += PROVIDER_SETUP_TTL_MS + 1
    await expect(service.save({ testId: tested.testId, bindingConsent: true, projectConsent: true })).rejects.toThrow(/expired/)
    await credentials.set(PROVIDER_SETUP_KEY, JSON.stringify({
      version: 1, provider: 'openai', baseUrl: 'https://api.openai.com/v1', host: 'api.openai.com',
      model: 'gpt-4.1', apiKey: 'secret-key-value', bindingConsent: false,
    }))
    await expect(loadSavedProviderConfig(credentials)).resolves.toBeUndefined()
  })

  it('revokes project consent when binding consent is revoked or provider is deleted', async () => {
    const { service, egress, credentials } = setup()
    const tested = await service.test({ provider: 'openrouter', model: 'openai/gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    await service.save({ testId: tested.testId, bindingConsent: true, projectConsent: true })
    await service.revokeBindingConsent()
    expect(egress.revokeConsent).toHaveBeenCalledTimes(1)
    expect(JSON.parse((await credentials.get(PROVIDER_SETUP_KEY))!).bindingConsent).toBe(false)
    expect(await loadSavedProviderConfig(credentials)).toBeUndefined()

    await service.deleteProvider()
    expect(egress.revokeConsent).toHaveBeenCalledTimes(2)
    await expect(credentials.get(PROVIDER_SETUP_KEY)).resolves.toBeUndefined()
  })


  it('revokes project consent if the final credential write fails', async () => {
    const { service, credentials, egress } = setup()
    const tested = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    const persist = credentials.set.bind(credentials)
    let writes = 0
    vi.spyOn(credentials, 'set').mockImplementation(async (key, value) => {
      writes += 1
      if (writes === 2) throw new Error('credential backend unavailable')
      await persist(key, value)
    })
    await expect(service.save({ testId: tested.testId, bindingConsent: true, projectConsent: true })).rejects.toThrow(/credential backend unavailable/)
    expect(egress.revokeConsent).toHaveBeenCalledTimes(1)
    await expect(egress.status()).resolves.toMatchObject({ consented: false })
    await expect(loadSavedProviderConfig(credentials)).resolves.toBeUndefined()
  })

  it('does not retain a successful test that finishes after consent revocation', async () => {
    const { credentials, egress, provider } = setup()
    let resolveTest: ((result: ProviderConnectionResult) => void) | undefined
    let markStarted: (() => void) | undefined
    const started = new Promise<void>((resolve) => { markStarted = resolve })
    const pendingResult = new Promise<ProviderConnectionResult>((resolve) => { resolveTest = resolve })
    const service = new ProviderSetupService({
      credentials, egress, createId: () => 't'.repeat(32), createProvider: () => provider,
      testConnection: async () => { markStarted?.(); return pendingResult },
    })
    const testing = service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    await started
    await service.revokeProjectConsent()
    resolveTest?.({ ok: true, latencyMs: 10, model: 'gpt-test' })
    const result = await testing
    expect(result).toMatchObject({ ok: false, error: { kind: 'cancelled' } })
    await expect(service.save({ testId: 't'.repeat(32), bindingConsent: true, projectConsent: true })).rejects.toThrow(/expired or is unknown/)
  })

  it('rolls back a save that races with project-consent revocation', async () => {
    const { credentials, provider } = setup()
    let allowGrant: (() => void) | undefined
    let grantStarted: (() => void) | undefined
    const grantGate = new Promise<void>((resolve) => { allowGrant = resolve })
    const started = new Promise<void>((resolve) => { grantStarted = resolve })
    let consented = false
    const egress = {
      registerSecret: vi.fn(),
      grantConsent: vi.fn(async () => { grantStarted?.(); await grantGate; consented = true; return { projectId: 'demo', consented, decidedAt: new Date(1_000).toISOString() } }),
      revokeConsent: vi.fn(async () => { consented = false; return { projectId: 'demo', consented, decidedAt: new Date(2_000).toISOString() } }),
      status: vi.fn(async () => ({ projectId: 'demo', consented, allowedHosts: ['api.openai.com'] })),
    } as unknown as EgressPolicy
    const service = new ProviderSetupService({ credentials, egress, createId: () => 't'.repeat(32), createProvider: () => provider, testConnection: async () => ({ ok: true, latencyMs: 10, model: 'gpt-test' }) })
    const tested = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    const saving = service.save({ testId: tested.testId, bindingConsent: true, projectConsent: true })
    await started
    await service.revokeProjectConsent()
    allowGrant?.()
    await expect(saving).rejects.toThrow(/cancelled by a consent change/)
    expect(egress.revokeConsent).toHaveBeenCalledTimes(2)
    await expect(egress.status()).resolves.toMatchObject({ consented: false })
    const stored = JSON.parse((await credentials.get(PROVIDER_SETUP_KEY))!)
    expect(stored.bindingConsent).toBe(false)
  })
  it('serializes provider saves across tests and rejects duplicate attempts', async () => {
    const { credentials, provider } = setup()
    let allowGrant: (() => void) | undefined
    let grantStarted: (() => void) | undefined
    let nextId = 0
    const grantGate = new Promise<void>((resolve) => { allowGrant = resolve })
    const started = new Promise<void>((resolve) => { grantStarted = resolve })
    let consented = false
    const egress = {
      registerSecret: vi.fn(),
      grantConsent: vi.fn(async () => { grantStarted?.(); await grantGate; consented = true; return { projectId: 'demo', consented, decidedAt: new Date(1_000).toISOString() } }),
      revokeConsent: vi.fn(async () => { consented = false; return { projectId: 'demo', consented, decidedAt: new Date(2_000).toISOString() } }),
      status: vi.fn(async () => ({ projectId: 'demo', consented, allowedHosts: ['api.openai.com'] })),
    } as unknown as EgressPolicy
    const service = new ProviderSetupService({ credentials, egress, createId: () => (++nextId).toString().padEnd(32, 't'), createProvider: () => provider, testConnection: async () => ({ ok: true, latencyMs: 10, model: 'gpt-test' }) })
    const first = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    const second = await service.test({ provider: 'openai', model: 'gpt-4.1-mini', apiKey: 'another-secret-key', acknowledgeRemote: true })
    const saving = service.save({ testId: first.testId, bindingConsent: true, projectConsent: true })
    await started
    await expect(service.save({ testId: first.testId, bindingConsent: true, projectConsent: true })).rejects.toThrow(/already being saved/)
    await expect(service.save({ testId: second.testId, bindingConsent: true, projectConsent: true })).rejects.toThrow(/another provider save is already in progress/)
    allowGrant?.()
    await expect(saving).resolves.toMatchObject({ saved: true })
    await expect(service.save({ testId: second.testId, bindingConsent: true, projectConsent: true })).rejects.toThrow(/already saved/)
  })

  it('does not restore provider credentials when deletion races with save', async () => {
    const { credentials, provider } = setup()
    let allowGrant: (() => void) | undefined
    let grantStarted: (() => void) | undefined
    const grantGate = new Promise<void>((resolve) => { allowGrant = resolve })
    const started = new Promise<void>((resolve) => { grantStarted = resolve })
    let consented = false
    const egress = {
      registerSecret: vi.fn(),
      grantConsent: vi.fn(async () => { grantStarted?.(); await grantGate; consented = true; return { projectId: 'demo', consented, decidedAt: new Date(1_000).toISOString() } }),
      revokeConsent: vi.fn(async () => { consented = false; return { projectId: 'demo', consented, decidedAt: new Date(2_000).toISOString() } }),
      status: vi.fn(async () => ({ projectId: 'demo', consented, allowedHosts: ['api.openai.com'] })),
    } as unknown as EgressPolicy
    const service = new ProviderSetupService({ credentials, egress, createId: () => 't'.repeat(32), createProvider: () => provider, testConnection: async () => ({ ok: true, latencyMs: 10, model: 'gpt-test' }) })
    const tested = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    const saving = service.save({ testId: tested.testId, bindingConsent: true, projectConsent: true })
    await started
    await service.deleteProvider()
    allowGrant?.()
    await expect(saving).rejects.toThrow(/cancelled by a consent change/)
    await expect(credentials.get(PROVIDER_SETUP_KEY)).resolves.toBeUndefined()
    await expect(egress.status()).resolves.toMatchObject({ consented: false })
  })
  it('requires a saved binding and active host allowlist to renew project consent', async () => {
    const { service, egress } = setup()
    const tested = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    await service.save({ testId: tested.testId, bindingConsent: true, projectConsent: true })
    await service.revokeProjectConsent()
    await service.grantProjectConsent()
    await expect(egress.status()).resolves.toMatchObject({ consented: true })
    await service.revokeBindingConsent()
    await expect(service.grantProjectConsent()).rejects.toThrow(/binding consent is required/)
  })

  it('rolls back a project-consent renewal that races with revocation', async () => {
    const { credentials, provider } = setup()
    await credentials.set(PROVIDER_SETUP_KEY, JSON.stringify({ version: 1, provider: 'openai', baseUrl: 'https://api.openai.com/v1', host: 'api.openai.com', model: 'gpt-4.1', apiKey: 'secret-key-value', bindingConsent: true }))
    let allowGrant: (() => void) | undefined
    let grantStarted: (() => void) | undefined
    const grantGate = new Promise<void>((resolve) => { allowGrant = resolve })
    const started = new Promise<void>((resolve) => { grantStarted = resolve })
    let consented = false
    const egress = {
      registerSecret: vi.fn(),
      grantConsent: vi.fn(async () => { grantStarted?.(); await grantGate; consented = true; return { projectId: 'demo', consented, decidedAt: new Date(1_000).toISOString() } }),
      revokeConsent: vi.fn(async () => { consented = false; return { projectId: 'demo', consented, decidedAt: new Date(2_000).toISOString() } }),
      status: vi.fn(async () => ({ projectId: 'demo', consented, allowedHosts: ['api.openai.com'] })),
    } as unknown as EgressPolicy
    const service = new ProviderSetupService({ credentials, egress, createProvider: () => provider })
    const granting = service.grantProjectConsent()
    await started
    await service.revokeProjectConsent()
    allowGrant?.()
    await expect(granting).rejects.toThrow(/cancelled by a consent change/)
    expect(egress.revokeConsent).toHaveBeenCalledTimes(2)
    await expect(egress.status()).resolves.toMatchObject({ consented: false })
  })
  it('does not renew project consent for a host outside the active allowlist', async () => {
    const { service, egress } = setup()
    const tested = await service.test({ provider: 'openrouter', model: 'openai/gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    await service.save({ testId: tested.testId, bindingConsent: true, projectConsent: true })
    await service.revokeProjectConsent()
    await expect(service.grantProjectConsent()).rejects.toThrow(/not on the active project model-egress allowlist/)
    await expect(egress.status()).resolves.toMatchObject({ consented: false })
  })
  it('clears pending tests when project consent is revoked', async () => {
    const { service, egress } = setup()
    const tested = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    await service.revokeProjectConsent()
    expect(egress.revokeConsent).toHaveBeenCalledTimes(1)
    await expect(service.save({ testId: tested.testId, bindingConsent: true, projectConsent: true })).rejects.toThrow(/expired or is unknown/)
  })

  it('revokes project egress before a failed binding-consent persistence attempt', async () => {
    const { service, credentials, egress } = setup()
    const tested = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    await service.save({ testId: tested.testId, bindingConsent: true, projectConsent: true })
    vi.spyOn(credentials, 'set').mockRejectedValue(new Error('credential backend unavailable'))
    await expect(service.revokeBindingConsent()).rejects.toThrow(/credential backend unavailable/)
    expect(egress.revokeConsent).toHaveBeenCalledTimes(1)
    await expect(egress.status()).resolves.toMatchObject({ consented: false })
  })
  it('revokes project egress consent without deleting the saved provider', async () => {
    const { service, egress, credentials } = setup()
    const tested = await service.test({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    await service.save({ testId: tested.testId, bindingConsent: true, projectConsent: true })
    await service.revokeProjectConsent()
    expect(egress.revokeConsent).toHaveBeenCalledTimes(1)
    expect(JSON.parse((await credentials.get(PROVIDER_SETUP_KEY))!).bindingConsent).toBe(true)
  })
})
