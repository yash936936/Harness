import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { CredentialStore } from '../src/bundles/app-core/credentials.js'
import type { EgressPolicy } from '../src/bundles/egress/index.js'
import type { LLMProvider } from '../src/bundles/model-adapter/index.js'
import type { ProviderConnectionResult } from '../src/bundles/app-core/provider-connection.js'
import { LocalApiServer } from '../src/server/local-api.js'
import { FileProviderSetupAudit } from '../src/server/provider-setup-audit.js'
import { createProviderSetupMutationRoutes } from '../src/server/provider-setup-routes.js'
import { ProviderSetupService } from '../src/server/provider-setup.js'

const roots: string[] = []

async function fixture(options: { failSecondCredentialWrite?: boolean } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'harness-provider-routes-'))
  roots.push(root)
  const values = new Map<string, string>()
  let writes = 0
  const credentials: CredentialStore = {
    get: async (key) => values.get(key),
    set: async (key, value) => {
      writes++
      if (options.failSecondCredentialWrite && writes === 2) throw new Error('credential backend unavailable')
      values.set(key, value)
    },
    delete: async (key) => { values.delete(key) },
  }
  let consented = false
  const egress = {
    registerSecret: () => {},
    grantConsent: async () => { consented = true; return { projectId: 'demo', consented, decidedAt: new Date().toISOString() } },
    revokeConsent: async () => { consented = false; return { projectId: 'demo', consented, decidedAt: new Date().toISOString() } },
    status: async () => ({ projectId: 'demo', consented, allowedHosts: ['api.openai.com'] }),
  } as unknown as EgressPolicy
  let connectionResult: ProviderConnectionResult = { ok: true, latencyMs: 5, model: 'gpt-4.1' }
  const auditPath = join(root, '.harness', 'provider-setup-events.jsonl')
  const audit = new FileProviderSetupAudit(auditPath)
  const service = new ProviderSetupService({
    credentials,
    storageKey: 'provider-setup:demo',
    egress,
    audit,
    createId: () => 't'.repeat(32),
    createProvider: () => ({ egress: { host: 'api.openai.com', remote: true }, complete: async () => ({}) } as unknown as LLMProvider),
    testConnection: async () => connectionResult,
  })
  const server = new LocalApiServer({
    readRoutes: {
      '/api/v1/provider-setup': () => service.status([]),
      '/api/v1/egress': () => egress.status(),
    },
    mutationRoutes: createProviderSetupMutationRoutes(service, () => []),
  })
  const address = await server.start(0)
  const session = await fetch(`${address.url}/api/v1/session`, {
    method: 'POST', headers: { origin: address.url, 'content-type': 'application/json' },
    body: JSON.stringify({ secret: server.takeBootstrapSecret() }),
  })
  const { token } = await session.json() as { token: string }
  const post = async (path: string, body: unknown) => fetch(`${address.url}${path}`, {
    method: 'POST',
    headers: { origin: address.url, 'content-type': 'application/json', 'x-harness-session': token },
    body: JSON.stringify(body),
  })
  const get = async (path: string) => fetch(`${address.url}${path}`, { headers: { origin: address.url, 'x-harness-session': token } })
  return {
    post,
    get,
    close: () => server.stop(),
    setConnectionResult: (result: ProviderConnectionResult) => { connectionResult = result },
    readAudit: async () => (await readFile(auditPath, 'utf8')).trimEnd().split(String.fromCharCode(10)).map((line) => JSON.parse(line) as Record<string, unknown>),
    values,
    get consented() { return consented },
  }
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe('provider setup HTTP integration', () => {
  it('rejects invalid credentials and records unsupported-model and timeout outcomes', async () => {
    const app = await fixture()
    try {
      const invalid = await app.post('/api/v1/providers/test', {
        provider: 'openai', model: 'gpt-4.1', apiKey: 'short', acknowledgeRemote: true,
      })
      expect(invalid.status).toBe(400)

      app.setConnectionResult({ ok: false, error: { kind: 'invalid_request', message: 'model not found' } })
      const unsupported = await app.post('/api/v1/providers/test', {
        provider: 'openai', model: 'not-a-supported-model', apiKey: 'secret-key-value', acknowledgeRemote: true,
      })
      expect(unsupported.status).toBe(200)
      expect(await unsupported.json()).toMatchObject({ data: { ok: false, error: { kind: 'invalid_request' } } })

      app.setConnectionResult({ ok: false, error: { kind: 'timeout', message: 'no response within 20000ms' } })
      const timeout = await app.post('/api/v1/providers/test', {
        provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true,
      })
      expect(timeout.status).toBe(200)
      expect(await timeout.json()).toMatchObject({ data: { ok: false, error: { kind: 'timeout' } } })

      const events = await app.readAudit()
      expect(events.map((event) => event.phase)).toEqual(['started', 'failed', 'started', 'failed'])
      expect(JSON.stringify(events)).not.toContain('secret-key-value')
      expect(JSON.stringify(events)).not.toContain('model not found')
    } finally {
      await app.close()
    }
  })

  it('fails closed when the final credential save is interrupted', async () => {
    const app = await fixture({ failSecondCredentialWrite: true })
    try {
      const tested = await app.post('/api/v1/providers/test', {
        provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true,
      })
      const { data } = await tested.json() as { data: { testId: string } }
      const saved = await app.post('/api/v1/providers/save', {
        testId: data.testId, bindingConsent: true, projectConsent: true,
      })
      expect(saved.status).toBe(500)
      expect(app.consented).toBe(false)
      const status = await (await app.get('/api/v1/provider-setup')).json() as { data: { bindingConsent: boolean; projectConsent: boolean } }
      expect(status.data.bindingConsent).toBe(false)
      expect(status.data.projectConsent).toBe(false)
      const events = await app.readAudit()
      expect(events.map((event) => `${event.action}:${event.phase}`)).toEqual([
        'test:started', 'test:succeeded', 'save:started', 'save:failed',
      ])
    } finally {
      await app.close()
    }
  })

  it('revokes project egress through the authenticated route and audits the result', async () => {
    const app = await fixture()
    try {
      const tested = await app.post('/api/v1/providers/test', {
        provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true,
      })
      const { data } = await tested.json() as { data: { testId: string } }
      const saved = await app.post('/api/v1/providers/save', {
        testId: data.testId, bindingConsent: true, projectConsent: true,
      })
      expect(saved.status).toBe(200)
      expect(app.consented).toBe(true)
      const revoked = await app.post('/api/v1/egress/revoke', { confirm: true })
      expect(revoked.status).toBe(200)
      expect(await revoked.json()).toEqual({ data: { revoked: true } })
      expect(app.consented).toBe(false)
      const events = await app.readAudit()
      expect(events.map((event) => `${event.action}:${event.phase}`)).toContain('project-consent-revoke:succeeded')
    } finally {
      await app.close()
    }
  })
})
