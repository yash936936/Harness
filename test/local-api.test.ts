import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocalApiRouteError, LocalApiServer } from '../src/server/local-api.js'

const servers: LocalApiServer[] = []
const directories: string[] = []
const tokens = new Map<string, string>()
const bootstrapSecrets = new Map<string, string>()
async function getToken(origin: string): Promise<string> {
  const cached = tokens.get(origin)
  if (cached) return cached
  const secret = bootstrapSecrets.get(origin)
  if (!secret) throw new Error('test bootstrap secret is unavailable')
  const response = await fetch(origin + '/api/v1/session', {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ secret }),
  })
  const body = await response.json() as { token: string }
  if (!response.ok || typeof body.token !== 'string') throw new Error('test session bootstrap failed')
  bootstrapSecrets.delete(origin)
  tokens.set(origin, body.token)
  return body.token
}
async function apiGet(origin: string, path: string, headers: Record<string, string> = {}): Promise<Response> {
  const token = await getToken(origin)
  return fetch(origin + path, { headers: { ...headers, 'x-harness-session': token } })
}
async function rawGet(url: string, headers: Record<string, string>): Promise<{ statusCode?: number }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest(url, { headers }, (response) => {
      response.resume()
      response.once('end', () => resolve({ statusCode: response.statusCode }))
    })
    request.once('error', reject)
    request.end()
  })
}

async function start(options: ConstructorParameters<typeof LocalApiServer>[0] = {}) {
  const server = new LocalApiServer(options)
  servers.push(server)
  const address = await server.start()
  const bootstrapSecret = server.takeBootstrapSecret()
  bootstrapSecrets.set(address.url, bootstrapSecret)
  return { server, address, origin: address.url, bootstrapSecret }
}

afterEach(async () => {
  tokens.clear()
  bootstrapSecrets.clear()
  await Promise.all(servers.splice(0).map((server) => server.stop()))
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('LocalApiServer', () => {
  it('rejects route registrations outside the versioned API namespace and reserved paths', () => {
    expect(() => new LocalApiServer({ readRoutes: { '/health': () => ({ ok: true }) } })).toThrow(/invalid or reserved route/)
    expect(() => new LocalApiServer({ mutationRoutes: { '/api/v1/session': { validate: () => true, handle: () => ({ ok: true }) } } })).toThrow(/invalid or reserved route/)
    expect(() => new LocalApiServer({ readRoutes: { '/api/v1/../admin': () => ({ ok: true }) } })).toThrow(/invalid or reserved route/)
  })

  it('returns safe route-level conflict details without exposing an internal stack', async () => {
    const { origin } = await start({ mutationRoutes: {
      '/api/v1/provider-save': { validate: () => true, handle: () => { throw new LocalApiRouteError(409, 'conflict', 'a provider setup is already saved') } },
    } })
    const token = await getToken(origin)
    const response = await fetch(origin + '/api/v1/provider-save', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', 'x-harness-session': token },
      body: '{}',
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: { code: 'conflict', message: 'a provider setup is already saved' } })
  })
  it('passes bounded query parameters to read routes and rejects duplicate or oversized values', async () => {
    const { origin } = await start({
      readRoutes: {
        '/api/v1/page': ({ request }) => ({ query: request.query ?? {} }),
      },
    })
    const page = await apiGet(origin, '/api/v1/page?limit=25&cursor=abc')
    expect(page.status).toBe(200)
    expect(await page.json()).toEqual({ data: { query: { limit: '25', cursor: 'abc' } } })

    const duplicate = await apiGet(origin, '/api/v1/page?limit=25&limit=50')
    expect(duplicate.status).toBe(400)
    expect(await duplicate.json()).toMatchObject({ error: { code: 'invalid_request' } })

    const oversized = await apiGet(origin, `/api/v1/page?cursor=${'x'.repeat(2_100)}`)
    expect(oversized.status).toBe(400)
  })

  it('keeps query parameters disabled on built-in and mutation routes', async () => {
    const { origin } = await start({
      readRoutes: { '/api/v1/read': () => ({ ok: true }) },
      mutationRoutes: { '/api/v1/write': { validate: () => true, handle: () => ({ ok: true }) } },
    })
    expect((await apiGet(origin, '/api/v1/health?extra=1')).status).toBe(400)
    expect((await apiGet(origin, '/api/v1/read?x=1&x=2')).status).toBe(400)
    const token = await getToken(origin)
    const mutation = await fetch(`${origin}/api/v1/write?x=1`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', 'x-harness-session': token },
      body: '{}',
    })
    expect(mutation.status).toBe(400)
  })

  it('binds only to IPv4 loopback and reports health without CORS headers', async () => {
    const { address, origin } = await start()
    expect(address.host).toBe('127.0.0.1')
    const response = await apiGet(origin, '/api/v1/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ status: 'ok', apiVersion: 1 })
    expect(response.headers.get('access-control-allow-origin')).toBeNull()
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('rejects an unexpected Host header', async () => {
    const { origin } = await start()
    const response = await rawGet(`${origin}/api/v1/health`, { host: 'attacker.example' })
    expect(response.statusCode).toBe(403)
  })

  it('rejects cross-origin and cross-site requests', async () => {
    const { origin } = await start()
    const token = await getToken(origin)
    const crossOrigin = await fetch(`${origin}/api/v1/health`, { headers: { origin: 'http://attacker.example', 'x-harness-session': token } })
    expect(crossOrigin.status).toBe(403)
    const crossSite = await rawGet(`${origin}/api/v1/health`, { 'sec-fetch-site': 'cross-site', 'x-harness-session': token })
    expect(crossSite.statusCode).toBe(403)
  })

  it('requires the one-time terminal secret to bootstrap a session and rejects replay', async () => {
    const { origin, bootstrapSecret, server } = await start()
    expect(() => server.takeBootstrapSecret()).toThrow(/already been displayed/)
    const forgedOriginOnly = await fetch(`${origin}/api/v1/session`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ secret: 'a'.repeat(43) }),
    })
    expect(forgedOriginOnly.status).toBe(403)
    const missingOrigin = await fetch(`${origin}/api/v1/session`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ secret: bootstrapSecret }),
    })
    expect(missingOrigin.status).toBe(403)
    const allowed = await fetch(`${origin}/api/v1/session`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ secret: bootstrapSecret }),
    })
    expect(allowed.status).toBe(200)
    expect(await allowed.json()).toMatchObject({ token: expect.any(String) })
    const replay = await fetch(`${origin}/api/v1/session`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ secret: bootstrapSecret }),
    })
    expect(replay.status).toBe(403)
    const legacyGet = await fetch(`${origin}/api/v1/session`, { headers: { origin } })
    expect(legacyGet.status).toBe(405)
  })

  it('requires the process token for health, capability, and custom read routes', async () => {
    const { origin } = await start({ readRoutes: { '/api/v1/read': () => ({ ok: true }) } })
    expect((await fetch(origin + '/api/v1/health')).status).toBe(403)
    expect((await fetch(origin + '/api/v1/capabilities')).status).toBe(403)
    expect((await fetch(origin + '/api/v1/read')).status).toBe(403)
    const token = await getToken(origin)
    const response = await fetch(origin + '/api/v1/read', { headers: { 'x-harness-session': token } })
    expect(response.status).toBe(200)
  })

  it('requires the process token and same-origin header for every mutation', async () => {
    const handler = vi.fn((context: { request: { body?: unknown } }) => ({ received: context.request.body }))
    const { origin } = await start({ mutationRoutes: { '/api/v1/example': { validate: (body) => !!body && typeof body === 'object' && !Array.isArray(body) && 'ok' in body, handle: handler } } })
    const missing = await fetch(`${origin}/api/v1/example`, {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{"ok":true}',
    })
    expect(missing.status).toBe(403)
    expect(handler).not.toHaveBeenCalled()

    const token = await getToken(origin)
    const accepted = await fetch(`${origin}/api/v1/example`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', 'x-harness-session': token },
      body: '{"ok":true}',
    })
    expect(accepted.status).toBe(200)
    expect(await accepted.json()).toEqual({ data: { received: { ok: true } } })
    expect(handler).toHaveBeenCalledTimes(1)
    const invalid = await fetch(`${origin}/api/v1/example`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', 'x-harness-session': token },
      body: '[]',
    })
    expect(invalid.status).toBe(400)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('rejects malformed JSON, non-JSON content, and oversized bodies', async () => {
    const { origin } = await start({ mutationRoutes: { '/api/v1/example': { validate: (body) => !!body && typeof body === 'object' && !Array.isArray(body), handle: () => ({ ok: true }) } }, maxBodyBytes: 64 })
    const token = await getToken(origin)
    const headers = { origin, 'x-harness-session': token }
    const wrongType = await fetch(`${origin}/api/v1/example`, {
      method: 'POST', headers: { ...headers, 'content-type': 'text/plain' }, body: 'x',
    })
    expect(wrongType.status).toBe(415)
    const malformed = await fetch(`${origin}/api/v1/example`, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: '{',
    })
    expect(malformed.status).toBe(400)
    const tooLarge = await fetch(`${origin}/api/v1/example`, {
      method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ long: 'x'.repeat(100) }),
    })
    expect(tooLarge.status).toBe(413)
  })

  it('returns stable not-found and method errors without exposing exception details', async () => {
    const { origin } = await start()
    const missing = await apiGet(origin, '/api/v1/unknown')
    expect(missing.status).toBe(404)
    expect(await missing.json()).toMatchObject({ error: { code: 'not_found' } })
    const method = await fetch(`${origin}/api/v1/health`, { method: 'DELETE' })
    expect(method.status).toBe(405)
    expect(await method.json()).toMatchObject({ error: { code: 'invalid_request' } })
  })

  it('preserves bounded full task-detail text while enforcing the response byte ceiling', async () => {
    const detail = 'हिंदी परिणाम '.repeat(1_000)
    const { origin } = await start({ readRoutes: { '/api/v1/detail': () => ({ prompt: detail, result: detail }) } })
    const response = await apiGet(origin, '/api/v1/detail')
    expect(response.status).toBe(200)
    const body = await response.json() as { data: { prompt: string; result: string } }
    expect(body.data.prompt).toBe(detail)
    expect(body.data.result).toBe(detail)
    expect(Buffer.byteLength(JSON.stringify(body), 'utf8')).toBeLessThan(256 * 1024)
  })

  it('sanitizes response depth, collection size, secret-bearing keys, and string length', async () => {
    const redact = vi.fn((value: unknown) => value)
    const { origin } = await start({
      redact,
      capabilities: () => ({
        profile: 'coding',
        apiKey: 'must-not-leave-server',
        nested: { password: 'must-not-leave-server' },
        values: Array.from({ length: 150 }, (_, index) => index),
        detail: 'x'.repeat(5_000),
      }),
    })
    const response = await apiGet(origin, '/api/v1/capabilities')
    const body = await response.json() as { capabilities: Record<string, unknown> }
    expect(body.capabilities).not.toHaveProperty('apiKey')
    expect(body.capabilities.nested).toEqual({})
    expect((body.capabilities.values as unknown[])).toHaveLength(100)
    expect(body.capabilities.detail).toHaveLength(5_000)
    expect(redact).toHaveBeenCalledTimes(1)
  })

  it('redacts every configured runtime read route before JSON serialization', async () => {
    const paths = [
      '/api/v1/providers',
      '/api/v1/tools',
      '/api/v1/tool-activity',
      '/api/v1/egress',
      '/api/v1/budgets',
      '/api/v1/provider-setup',
      '/api/v1/doctor',
    ]
    const readRoutes = Object.fromEntries(paths.map((path) => [path, () => ({
      route: path,
      visible: 'safe metadata',
      nested: { apiKey: 'must-not-leave-server', credential: 'must-not-leave-server' },
    })]))
    const redact = vi.fn((value: unknown) => value)
    const { origin } = await start({ readRoutes, redact })

    for (const path of paths) {
      const response = await apiGet(origin, path)
      expect(response.status).toBe(200)
      const body = await response.json() as { data: Record<string, unknown> }
      expect(body.data.route).toBe(path)
      expect(body.data.visible).toBe('safe metadata')
      expect(body.data.nested).toEqual({})
      expect(JSON.stringify(body)).not.toContain('must-not-leave-server')
    }
    expect(redact).toHaveBeenCalledTimes(paths.length)
  })

  it('preserves budget token counts and credential source while redacting exact secret fields', async () => {
    const { origin } = await start({
      capabilities: () => ({
        tokens: { used: 3, hard: 10 },
        credentials: { active: 'keychain', apiKey: 'must-not-leave-server' },
        token: 'must-not-leave-server',
        accessToken: 'must-not-leave-server',
        sessionToken: 'must-not-leave-server',
        apiSecret: 'must-not-leave-server',
        'secret-key': 'must-not-leave-server',
        credential: 'must-not-leave-server',
      }),
    })
    const response = await apiGet(origin, '/api/v1/capabilities')
    const body = await response.json() as { capabilities: Record<string, unknown> }
    expect(body.capabilities).toMatchObject({
      tokens: { used: 3, hard: 10 },
      credentials: { active: 'keychain' },
    })
    expect(JSON.stringify(body)).not.toContain('must-not-leave-server')
  })

  it('replaces oversized route responses with a bounded stable error', async () => {
    const { origin } = await start({
      readRoutes: { '/api/v1/large': () => ({ detail: 'x'.repeat(2_000) }) },
      maxResponseBytes: 1_024,
    })
    const response = await apiGet(origin, '/api/v1/large')
    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({
      error: { code: 'internal_error', message: 'response exceeds the configured limit' },
    })
  })

  it('enforces a bounded request rate', async () => {
    const { origin } = await start({ maxRequestsPerMinute: 2 })
    expect((await apiGet(origin, '/api/v1/health')).status).toBe(200)
    const limited = await apiGet(origin, '/api/v1/health')
    expect(limited.status).toBe(429)
    expect(await limited.json()).toMatchObject({ error: { code: 'too_many_requests' } })
  })

  it('serves only files below the configured static root and falls back to the SPA entry point', async () => {
    const root = await mkdtemp(join(tmpdir(), 'harness-ui-static-'))
    directories.push(root)
    await mkdir(join(root, 'assets'))
    await writeFile(join(root, 'index.html'), '<main>Harness</main>')
    await writeFile(join(root, 'assets', 'app.js'), 'export const ready = true')
    const { origin } = await start({ staticRoot: root })
    const page = await fetch(origin)
    expect(page.status).toBe(200)
    expect(page.headers.get('content-type')).toContain('text/html')
    expect(await page.text()).toBe('<main>Harness</main>')
    const route = await fetch(`${origin}/sessions`)
    expect(await route.text()).toBe('<main>Harness</main>')
    const asset = await fetch(`${origin}/assets/app.js`)
    expect(asset.headers.get('content-type')).toContain('text/javascript')
    expect(await asset.text()).toContain('ready')
    const traversal = await fetch(`${origin}/..%2fsecret.txt`)
    expect(traversal.status).toBe(400)
    const apiMissing = await apiGet(origin, '/api/v1/missing')
    expect(apiMissing.status).toBe(404)
    const hidden = await fetch(`${origin}/.env`)
    expect(hidden.status).toBe(400)
  })

  it.skipIf(process.platform === 'win32')('refuses symlinked static assets', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'harness-ui-static-link-'))
    directories.push(parent)
    const root = join(parent, 'public')
    await mkdir(root)
    const outside = join(parent, 'outside-ui-secret.txt')
    await writeFile(outside, 'outside')
    await symlink(outside, join(root, 'secret.txt'))
    const { origin } = await start({ staticRoot: root })
    const response = await fetch(`${origin}/secret.txt`)
    expect(response.status).toBe(404)
  })

  it('rejects static assets that exceed the configured byte ceiling', async () => {
    const root = await mkdtemp(join(tmpdir(), 'harness-ui-static-size-'))
    directories.push(root)
    await writeFile(join(root, 'index.html'), 'x'.repeat(20))
    const { origin } = await start({ staticRoot: root, maxStaticAssetBytes: 10 })
    const response = await fetch(origin)
    expect(response.status).toBe(413)
  })

  it('stops cleanly and rejects duplicate starts', async () => {
    const { server } = await start()
    await expect(server.start()).rejects.toThrow('already running')
    await server.stop()
    await server.stop()
  })
})
