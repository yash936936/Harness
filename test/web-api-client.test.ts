import { describe, expect, it, vi } from 'vitest'
import { ApiClientError, createApiClient } from '../app/web/api.js'

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8' },
})

function createTestApiClient(fetcher: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>, timeoutMs = 5_000) {
  return createApiClient(async (input, init) => {
    if (String(input) === '/api/v1/session') return json({ token: 'process-token' })
    return fetcher(input, init)
  }, timeoutMs, () => 'test-bootstrap-secret')
}

describe('web API client', () => {
  it('validates the health and capability contracts', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      if (String(input).endsWith('/health')) return json({ status: 'ok', apiVersion: 1 })
      return json({ capabilities: { profile: 'coding', projectId: 'demo', services: { egress: true }, routes: { health: true } } })
    })
    const api = createTestApiClient(fetcher)
    await expect(api.getHealth()).resolves.toEqual({ status: 'ok', apiVersion: 1 })
    await expect(api.getCapabilities()).resolves.toEqual({
      profile: 'coding', projectId: 'demo', services: { egress: true }, routes: { health: true },
    })
    expect(fetcher).toHaveBeenCalledTimes(2)
  })

  it('rejects malformed capability and health payloads', async () => {
    const api = createTestApiClient(async () => json({ status: 'healthy', apiVersion: 2 }))
    await expect(api.getHealth()).rejects.toMatchObject({ kind: 'invalid-response' })
    const badCapabilities = createTestApiClient(async () => json({ capabilities: { profile: 'coding', projectId: 'demo', services: { egress: 'yes' }, routes: {} } }))
    await expect(badCapabilities.getCapabilities()).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('returns typed HTTP errors without exposing response internals', async () => {
    const api = createTestApiClient(async () => json({ error: { code: 'forbidden', message: 'same-origin required' } }, 403))
    await expect(api.getHealth()).rejects.toMatchObject({
      kind: 'http', status: 403, code: 'forbidden', message: 'same-origin required',
    })
  })

  it('classifies network and timeout failures separately', async () => {
    const network = createTestApiClient(async () => { throw new Error('socket details should not escape') })
    await expect(network.getHealth()).rejects.toMatchObject({ kind: 'network', message: 'The local API could not be reached.' })

    const timeout = createTestApiClient((_input, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
    }), 5)
    await expect(timeout.getHealth()).rejects.toMatchObject({ kind: 'timeout' })
  })

  it('fetches a same-origin mutation token once and keeps it in memory', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      if (String(input) === '/api/v1/session') return json({ token: 'process-token' })
      return json({ data: { accepted: true } })
    })
    const api = createApiClient(fetcher, 5_000, () => 'test-bootstrap-secret')
    await api.postJson('/api/v1/provider/consent', { consent: true })
    await api.postJson('/api/v1/provider/consent', { consent: false })
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(fetcher.mock.calls[0]?.[0]).toBe('/api/v1/session')
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ secret: 'test-bootstrap-secret' }) })
    expect(fetcher.mock.calls[1]?.[1]).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-Harness-Session': 'process-token', 'Content-Type': 'application/json' },
    })
    expect(fetcher.mock.calls[2]?.[1]).toMatchObject({
      headers: { 'X-Harness-Session': 'process-token' },
    })
  })

  it('shares the bootstrapped process token across browser tabs', async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    const values = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => { values.set(key, value) },
        removeItem: (key: string) => { values.delete(key) },
      },
    })
    try {
      let bootstrapRequests = 0
      const fetcher = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input) === '/api/v1/session') {
          bootstrapRequests++
          return json({ token: 'shared-process-token' })
        }
        return json({ status: 'ok', apiVersion: 1 })
      })
      const firstTab = createApiClient(fetcher, 5_000, () => 'test-bootstrap-secret')
      await expect(firstTab.getHealth()).resolves.toEqual({ status: 'ok', apiVersion: 1 })
      const secondTab = createApiClient(fetcher, 5_000, () => null)
      await expect(secondTab.getHealth()).resolves.toEqual({ status: 'ok', apiVersion: 1 })
      expect(bootstrapRequests).toBe(1)
      expect(fetcher).toHaveBeenCalledTimes(3)
    } finally {
      if (original) Object.defineProperty(globalThis, 'localStorage', original)
      else Reflect.deleteProperty(globalThis, 'localStorage')
    }
  })

  it('refreshes a stale process token once after a token-specific 403', async () => {
    let sessionRequests = 0
    const protectedTokens: string[] = []
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/v1/session') {
        sessionRequests++
        return json({ token: sessionRequests === 1 ? 'old-token' : 'new-token' })
      }
      const token = new Headers(init?.headers).get('X-Harness-Session') ?? ''
      protectedTokens.push(token)
      if (token === 'old-token') {
        return json({ error: { code: 'forbidden', message: 'invalid mutation session token' } }, 403)
      }
      return json({ status: 'ok', apiVersion: 1 })
    })
    const api = createApiClient(fetcher, 5_000, () => 'test-bootstrap-secret')
    await expect(api.getHealth()).resolves.toEqual({ status: 'ok', apiVersion: 1 })
    expect(sessionRequests).toBe(2)
    expect(protectedTokens).toEqual(['old-token', 'new-token'])
    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it('validates provider, tool catalog, and model-egress DTOs', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const path = String(input)
      if (path.endsWith('/providers')) return json({ data: { providers: ['ollama'] } })
      if (path.endsWith('/tools')) return json({ data: { tools: [{ name: 'read_file', description: 'Read a project file', actionClass: 'read-only' }] } })
      return json({ data: { projectId: 'demo', consented: false, allowedHosts: [] } })
    })
    const api = createTestApiClient(fetcher)
    await expect(api.getProviders()).resolves.toEqual({ providers: ['ollama'] })
    await expect(api.getTools()).resolves.toEqual({ tools: [{ name: 'read_file', description: 'Read a project file', actionClass: 'read-only' }] })
    await expect(api.getEgress()).resolves.toEqual({ projectId: 'demo', consented: false, allowedHosts: [] })
    const oversized = createTestApiClient(async () => json({ data: { tools: [{ name: 'n'.repeat(129), description: 'description', actionClass: 'read-only' }] } }))
    await expect(oversized.getTools()).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('validates bounded metadata-only tool activity entries', async () => {
    const api = createTestApiClient(async () => json({ data: { entries: [
      { timestamp: '2026-12-26T18:00:00.000Z', tool: 'read_file', actionClass: 'read-only', outcome: 'success' },
      { timestamp: '2026-12-26T18:01:00.000Z', tool: 'write_file', actionClass: 'real-fs-write', outcome: 'failure', errorKind: 'denied' },
    ] } }))
    await expect(api.getToolActivity()).resolves.toEqual({ entries: [
      { timestamp: '2026-12-26T18:00:00.000Z', tool: 'read_file', actionClass: 'read-only', outcome: 'success' },
      { timestamp: '2026-12-26T18:01:00.000Z', tool: 'write_file', actionClass: 'real-fs-write', outcome: 'failure', errorKind: 'denied' },
    ] })
    const malformed = createTestApiClient(async () => json({ data: { entries: [{ timestamp: 'yesterday', tool: 'x', outcome: 'success' }] } }))
    await expect(malformed.getToolActivity()).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('validates configured and unconfigured budget snapshots', async () => {
    const empty = createTestApiClient(async () => json({ data: { configured: false } }))
    await expect(empty.getBudgets()).resolves.toEqual({ configured: false })
    const status = Object.fromEntries(['task', 'session', 'day'].map((scope) => [scope, {
      used: 3, soft: 10, hard: 20, softBreached: false, hardBreached: false,
    }]))
    const configured = createTestApiClient(async () => json({ data: { configured: true, status: { requests: status, tokens: status } } }))
    const snapshot = await configured.getBudgets()
    expect(snapshot.configured).toBe(true)
    expect(snapshot.status?.requests.session.used).toBe(3)
  })


  it('validates the read-only doctor and local limiter snapshot', async () => {
    const api = createTestApiClient(async () => json({ data: {
      budgets: { configured: false },
      credentials: { active: 'file' },
      egress: { projectId: 'demo', consented: false, allowedHosts: [] },
      providers: ['ollama'],
      rateLimit: { perMinute: 8, maxConcurrent: 2, maxPending: 4, inFlight: 1, pending: 2, shared: true },
    } }))
    await expect(api.getDoctor()).resolves.toMatchObject({
      budgets: { configured: false },
      credentials: { active: 'file' },
      egress: { projectId: 'demo', consented: false },
      providers: ['ollama'],
      rateLimit: { perMinute: 8, maxConcurrent: 2, maxPending: 4, inFlight: 1, pending: 2, shared: true },
    })
  })

  it('uses the shared local session token for provider setup mutations', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      if (String(input) === '/api/v1/session') return json({ token: 'session-secret' })
      if (String(input) === '/api/v1/providers/test') return json({ data: { ok: true, provider: 'openai', host: 'api.openai.com', model: 'gpt-4.1', testId: 't'.repeat(32), latencyMs: 12 } })
      if (String(input) === '/api/v1/providers/save') return json({ data: { saved: true, provider: 'openai', host: 'api.openai.com', model: 'gpt-4.1', restartRequired: true } })
      return json({ data: { stored: true, saved: true, active: false, registered: false, provider: 'openai', host: 'api.openai.com', model: 'gpt-4.1', bindingConsent: true, projectConsent: true, allowedHosts: [], activeRemoteProviders: [], lastTestedAt: '2026-12-25T00:00:00.000Z', lastTestLatencyMs: 12, restartRequired: true } })
    })
    const api = createApiClient(fetcher, 5_000, () => 'test-bootstrap-secret')
    const tested = await api.testProvider({ provider: 'openai', model: 'gpt-4.1', apiKey: 'secret-key-value', acknowledgeRemote: true })
    expect(tested).toMatchObject({ ok: true, testId: 't'.repeat(32), host: 'api.openai.com' })
    expect(fetcher.mock.calls[1]?.[1]).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-Harness-Session': 'session-secret', 'Content-Type': 'application/json' },
    })
    await expect(api.saveProvider({ testId: 't'.repeat(32), bindingConsent: true, projectConsent: true })).resolves.toMatchObject({ saved: true, restartRequired: true })
    await expect(api.getProviderSetup()).resolves.toMatchObject({ saved: true, provider: 'openai', bindingConsent: true, projectConsent: true })
  })

  it('validates bounded memory episode pages and compaction status', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).startsWith('/api/v1/memory/episodes')) return json({ data: {
        items: [{
          id: 'session-1:1', ts: '2026-12-26T10:00:00.000Z', sessionId: 'session-1', agentId: 'main',
          task: 'Inspect', approach: 'read_file', result: 'Complete', outcome: 'done', lesson: null,
          fromSeq: 1, toSeq: 8, steps: 2, toolCalls: 1,
        }],
        nextCursor: 'abc_123',
      } })
      return json({ data: { available: true, scope: 'current-process automatic compaction only', lastRun: null } })
    })
    const api = createTestApiClient(fetcher)
    await expect(api.getMemoryEpisodes({ limit: 25, cursor: 'prior_cursor' })).resolves.toMatchObject({
      items: [{ sessionId: 'session-1', fromSeq: 1, toSeq: 8, outcome: 'done' }],
      nextCursor: 'abc_123',
    })
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('limit=25')
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('cursor=prior_cursor')
    await expect(api.getMemoryCompaction()).resolves.toMatchObject({ available: true, lastRun: null })
  })

  it('rejects malformed or oversized memory response records', async () => {
    const malformed = createTestApiClient(async () => json({ data: { items: [{ id: 'x', ts: 'now' }] } }))
    await expect(malformed.getMemoryEpisodes()).rejects.toMatchObject({ kind: 'invalid-response' })
    const oversized = createTestApiClient(async () => json({ data: { items: Array.from({ length: 41 }, () => ({})) } }))
    await expect(oversized.getMemoryEpisodes()).rejects.toMatchObject({ kind: 'invalid-response' })
    const badCompaction = createTestApiClient(async () => json({ data: { available: true, scope: 'x', lastRun: { ts: 'now', status: 'running' } } }))
    await expect(badCompaction.getMemoryCompaction()).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('rejects mutation paths outside the exact versioned API path shape', async () => {
    const api = createTestApiClient(async () => json({ token: 'unused' }))
    await expect(api.postJson('https://example.com/api/v1/consent', {})).rejects.toBeInstanceOf(ApiClientError)
    await expect(api.postJson('/api/v1/consent?all=true', {})).rejects.toBeInstanceOf(ApiClientError)
    await expect(api.postJson('/api/v1/../providers/test', {})).rejects.toBeInstanceOf(ApiClientError)
    await expect(api.postJson('/api/v1//providers/test', {})).rejects.toBeInstanceOf(ApiClientError)
    await expect(api.postJson('/api/v1/egress/grant', { confirm: true })).resolves.toBeDefined()
  })
})
