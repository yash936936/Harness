import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, open, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { assertNoSymlinkParents } from '../util/secure-file.js'

export interface LocalApiRequest {
  readonly method: 'GET' | 'POST'
  readonly path: string
  readonly body?: unknown
  readonly query?: Readonly<Record<string, string>>
}

export interface LocalApiRouteContext {
  readonly request: LocalApiRequest
}

export type LocalApiHandler = (context: LocalApiRouteContext) => unknown | Promise<unknown>

export interface LocalApiMutationRoute {
  /** Validate the route's versioned request DTO. Invalid input is rejected before the handler runs. */
  readonly validate: (body: unknown) => boolean
  readonly handle: LocalApiHandler
}

export interface LocalApiServerOptions {
  /** Read-only route handlers keyed by exact pathname, for example /api/v1/doctor. */
  readonly readRoutes?: Readonly<Record<string, LocalApiHandler>>
  /** Mutation handlers keyed by exact pathname. Every POST requires same-origin; all except the one-time session bootstrap also require the session token. */
  readonly mutationRoutes?: Readonly<Record<string, LocalApiMutationRoute>>
  readonly capabilities?: () => unknown | Promise<unknown>
  readonly maxBodyBytes?: number
  readonly maxResponseBytes?: number
  readonly maxConcurrentRequests?: number
  readonly maxRequestsPerMinute?: number
  /** Apply the active profile's secret redactor before any route data is serialized. */
  readonly redact?: (value: unknown) => unknown
  /** Optional built UI directory. Static files are served on the same loopback origin as the API. */
  readonly staticRoot?: string
  readonly maxStaticAssetBytes?: number
}

export interface LocalApiServerAddress {
  readonly host: '127.0.0.1'
  readonly port: number
  readonly url: string
}

type ApiErrorCode =
  | 'invalid_request'
  | 'forbidden'
  | 'conflict'
  | 'not_found'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'too_many_requests'
  | 'internal_error'

class ApiError extends Error {
  constructor(readonly status: number, readonly code: ApiErrorCode, message: string) {
    super(message)
  }
}

/** A route may return a safe, stable domain error without leaking internal exceptions. */
export class LocalApiRouteError extends ApiError {}

const DEFAULT_MAX_BODY = 16 * 1024
const DEFAULT_MAX_RESPONSE = 256 * 1024
const DEFAULT_MAX_CONCURRENT = 16
const DEFAULT_MAX_PER_MINUTE = 600
const LOOPBACK_HOST = '127.0.0.1'

/**
 * A deliberately small, same-origin API server. It binds only to IPv4 loopback,
 * has no CORS support, rejects unexpected Host/Origin values, and requires a
 * process-local token for every API route except the same-origin bootstrap endpoint.
 *
 * Route handlers must still enforce their domain service's authorization and
 * policy. This transport layer never creates replacement service instances.
 */
export class LocalApiServer {
  private server: Server | undefined
  private readonly sessionToken = randomBytes(32)
  private bootstrapSecretForConsole: string | undefined
  private bootstrapSecretDigest: Buffer | undefined
  private readonly maxBodyBytes: number
  private readonly maxResponseBytes: number
  private readonly maxConcurrentRequests: number
  private readonly maxRequestsPerMinute: number
  private activeRequests = 0
  private requestTimes: number[] = []
  private staticRoot: string | undefined
  private readonly maxStaticAssetBytes: number

  constructor(private readonly options: LocalApiServerOptions = {}) {
    const bootstrapSecret = randomBytes(32)
    this.bootstrapSecretForConsole = bootstrapSecret.toString('base64url')
    this.bootstrapSecretDigest = createHash('sha256').update(bootstrapSecret).digest()
    bootstrapSecret.fill(0)
    this.maxBodyBytes = boundedInteger(options.maxBodyBytes, DEFAULT_MAX_BODY, 1, 1024 * 1024, 'maxBodyBytes')
    this.maxResponseBytes = boundedInteger(options.maxResponseBytes, DEFAULT_MAX_RESPONSE, 1024, 1024 * 1024, 'maxResponseBytes')
    this.maxConcurrentRequests = boundedInteger(options.maxConcurrentRequests, DEFAULT_MAX_CONCURRENT, 1, 128, 'maxConcurrentRequests')
    this.maxRequestsPerMinute = boundedInteger(options.maxRequestsPerMinute, DEFAULT_MAX_PER_MINUTE, 1, 10_000, 'maxRequestsPerMinute')
    this.maxStaticAssetBytes = boundedInteger(options.maxStaticAssetBytes, 8 * 1024 * 1024, 1, 32 * 1024 * 1024, 'maxStaticAssetBytes')
    if (options.staticRoot !== undefined && !isAbsolute(options.staticRoot)) throw new RangeError('local-api: staticRoot must be an absolute path')
    validateRoutePaths(options.readRoutes)
    validateRoutePaths(options.mutationRoutes)
  }

  /** Return the one-time browser bootstrap secret for display in the local terminal. */
  takeBootstrapSecret(): string {
    const secret = this.bootstrapSecretForConsole
    if (!secret) throw new Error('local-api: bootstrap secret has already been displayed')
    this.bootstrapSecretForConsole = undefined
    return secret
  }

  private exchangeBootstrapSecret(secret: string): string {
    const expected = this.bootstrapSecretDigest
    if (!expected) throw new ApiError(403, 'forbidden', 'one-time startup secret has already been used')
    const supplied = Buffer.from(secret, 'base64url')
    const digest = createHash('sha256').update(supplied).digest()
    const matches = timingSafeEqual(digest, expected) && supplied.length === 32 && /^[A-Za-z0-9_-]{43}$/.test(secret)
    supplied.fill(0)
    digest.fill(0)
    if (!matches) throw new ApiError(403, 'forbidden', 'invalid one-time startup secret')
    expected.fill(0)
    this.bootstrapSecretDigest = undefined
    return this.sessionToken.toString('base64url')
  }

  async start(port = 0): Promise<LocalApiServerAddress> {
    if (this.server) throw new Error('local-api: server is already running')
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError('local-api: port must be an integer from 0 to 65535')

    if (this.options.staticRoot) {
      const root = await realpath(this.options.staticRoot)
      if (!(await stat(root)).isDirectory()) throw new Error('local-api: staticRoot must be a directory')
      this.staticRoot = root
    }

    const server = createServer({ maxHeaderSize: 16 * 1024 }, (request, response) => {
      void this.handle(request, response)
    })
    server.headersTimeout = 10_000
    server.requestTimeout = 15_000
    server.keepAliveTimeout = 5_000
    server.maxRequestsPerSocket = 100
    this.server = server

    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (error: Error) => {
          server.off('listening', onListening)
          reject(error)
        }
        const onListening = () => {
          server.off('error', onError)
          resolve()
        }
        server.once('error', onError)
        server.once('listening', onListening)
        server.listen(port, LOOPBACK_HOST)
      })
    } catch (error) {
      this.server = undefined
      throw error
    }

    const address = server.address()
    if (!address || typeof address === 'string') {
      await this.stop()
      throw new Error('local-api: server did not provide a TCP address')
    }
    return { host: LOOPBACK_HOST, port: address.port, url: `http://${LOOPBACK_HOST}:${address.port}` }
  }

  async stop(): Promise<void> {
    const server = this.server
    if (!server) return
    this.server = undefined
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
      server.closeAllConnections()
    })
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    this.setHeaders(response)
    try {
      this.assertLoopbackPeer(request)
      const address = this.server?.address()
      if (!address || typeof address === 'string') throw new ApiError(503, 'internal_error', 'server is not ready')
      this.assertHost(request, address.port)
      this.assertFetchSite(request)

      if (this.activeRequests >= this.maxConcurrentRequests) {
        throw new ApiError(429, 'too_many_requests', 'request concurrency limit reached')
      }
      this.enforceRateLimit()

      this.activeRequests++
      try {
        await this.dispatch(request, response, address.port)
      } finally {
        this.activeRequests--
      }
    } catch (error) {
      this.sendError(response, error)
    }
  }

  private async dispatch(request: IncomingMessage, response: ServerResponse, port: number): Promise<void> {
    const method = request.method
    if (method !== 'GET' && method !== 'POST') {
      response.setHeader('Allow', 'GET, POST')
      throw new ApiError(405, 'invalid_request', 'method is not supported')
    }

    const url = new URL(request.url ?? '/', `http://${LOOPBACK_HOST}:${port}`)
    if (url.hash) throw new ApiError(400, 'invalid_request', 'URL fragments are not supported')

    if (method === 'GET') {
      this.assertOptionalSameOrigin(request, port)
      if (url.pathname !== '/api/v1/session' && url.pathname.startsWith('/api/')) this.assertSessionToken(request)
      if (url.pathname === '/api/v1/health') {
        if (url.search) throw new ApiError(400, 'invalid_request', 'query parameters are not supported on this route')
        this.sendJson(response, 200, { status: 'ok', apiVersion: 1 })
        return
      }
      if (url.pathname === '/api/v1/capabilities') {
        if (url.search) throw new ApiError(400, 'invalid_request', 'query parameters are not supported on this route')
        const capabilities = await this.options.capabilities?.() ?? {}
        this.sendJson(response, 200, { capabilities: this.safeValue(capabilities) })
        return
      }
      if (url.pathname === '/api/v1/session') {
        throw new ApiError(405, 'invalid_request', 'session bootstrap requires POST')
      }
      const handler = this.options.readRoutes?.[url.pathname]
      if (handler) {
        const query = parseReadQuery(url.search)
        const result = await handler({ request: { method: 'GET', path: url.pathname, ...(Object.keys(query).length ? { query } : {}) } })
        this.sendJson(response, 200, { data: this.safeValue(result) })
        return
      }
      if (url.search) throw new ApiError(400, 'invalid_request', 'query parameters are not supported on this route')
      if (url.pathname.startsWith('/api/')) throw new ApiError(404, 'not_found', 'route not found')
      await this.serveStatic(url.pathname, response)
      return
    }

    if (url.search) throw new ApiError(400, 'invalid_request', 'query parameters are not supported on this route')
    this.assertSameOrigin(request, port)
    if (url.pathname === '/api/v1/session') {
      const body = await this.readJsonBody(request)
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).length !== 1 || !Object.hasOwn(body, 'secret') ||
          typeof (body as Record<string, unknown>).secret !== 'string' ||
          String((body as Record<string, unknown>).secret).length > 128) {
        throw new ApiError(400, 'invalid_request', 'session bootstrap requires only a startup secret')
      }
      this.sendJson(response, 200, { token: this.exchangeBootstrapSecret(String((body as Record<string, unknown>).secret)) })
      return
    }
    this.assertSessionToken(request)
    const route = this.options.mutationRoutes?.[url.pathname]
    if (!route) throw new ApiError(404, 'not_found', 'route not found')
    const body = await this.readJsonBody(request)
    if (!route.validate(body)) throw new ApiError(400, 'invalid_request', 'request body does not match the route schema')
    const result = await route.handle({ request: { method: 'POST', path: url.pathname, body } })
    this.sendJson(response, 200, { data: this.safeValue(result) })
  }

  private assertLoopbackPeer(request: IncomingMessage): void {
    const remote = request.socket.remoteAddress
    if (remote !== '127.0.0.1' && remote !== '::ffff:127.0.0.1') {
      throw new ApiError(403, 'forbidden', 'loopback clients only')
    }
  }

  private assertHost(request: IncomingMessage, port: number): void {
    const expected = `${LOOPBACK_HOST}:${port}`
    if (request.headers.host !== expected) throw new ApiError(403, 'forbidden', 'invalid Host header')
  }

  private assertFetchSite(request: IncomingMessage): void {
    const site = request.headers['sec-fetch-site']
    if (site !== undefined && site !== 'same-origin' && site !== 'none') {
      throw new ApiError(403, 'forbidden', 'cross-site requests are not allowed')
    }
  }

  private assertOptionalSameOrigin(request: IncomingMessage, port: number): void {
    const origin = request.headers.origin
    if (origin !== undefined) this.assertSameOrigin(request, port)
  }

  private assertSameOrigin(request: IncomingMessage, port: number): void {
    const origin = request.headers.origin
    if (origin !== `http://${LOOPBACK_HOST}:${port}`) {
      throw new ApiError(403, 'forbidden', 'same-origin request required')
    }
  }

  private assertSessionToken(request: IncomingMessage): void {
    const supplied = request.headers['x-harness-session']
    if (typeof supplied !== 'string') throw new ApiError(403, 'forbidden', 'mutation session token required')
    const actual = Buffer.from(supplied, 'base64url')
    if (actual.length !== this.sessionToken.length || !timingSafeEqual(actual, this.sessionToken)) {
      throw new ApiError(403, 'forbidden', 'invalid mutation session token')
    }
  }

  private async readJsonBody(request: IncomingMessage): Promise<unknown> {
    const contentType = request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase()
    if (contentType !== 'application/json') throw new ApiError(415, 'unsupported_media_type', 'application/json is required')
    const declared = request.headers['content-length']
    if (declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > this.maxBodyBytes)) {
      throw new ApiError(413, 'payload_too_large', 'request body exceeds the configured limit')
    }

    const chunks: Buffer[] = []
    let bytes = 0
    for await (const chunk of request) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      bytes += buffer.length
      if (bytes > this.maxBodyBytes) throw new ApiError(413, 'payload_too_large', 'request body exceeds the configured limit')
      chunks.push(buffer)
    }
    if (bytes === 0) return undefined
    try {
      return JSON.parse(Buffer.concat(chunks, bytes).toString('utf8')) as unknown
    } catch {
      throw new ApiError(400, 'invalid_request', 'request body must be valid JSON')
    }
  }

  private enforceRateLimit(): void {
    const now = Date.now()
    this.requestTimes = this.requestTimes.filter((time) => now - time < 60_000)
    if (this.requestTimes.length >= this.maxRequestsPerMinute) {
      throw new ApiError(429, 'too_many_requests', 'request rate limit reached')
    }
    this.requestTimes.push(now)
  }

  private async serveStatic(pathname: string, response: ServerResponse): Promise<void> {
    const root = this.staticRoot
    if (!root) throw new ApiError(404, 'not_found', 'route not found')
    let decoded: string
    try { decoded = decodeURIComponent(pathname) }
    catch { throw new ApiError(400, 'invalid_request', 'invalid asset path') }
    if (decoded.includes('\0') || decoded.includes('\\') || decoded.split('/').includes('..') || decoded.split('/').some((part) => part.startsWith('.'))) {
      throw new ApiError(400, 'invalid_request', 'invalid asset path')
    }

    const relativePath = decoded === '/' ? '/index.html' : decoded
    let candidate = resolve(root, `.${relativePath}`)
    const rel = relative(root, candidate)
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw new ApiError(404, 'not_found', 'asset not found')
    }

    let bytes: Buffer
    try {
      bytes = await this.readStaticFile(candidate)
    } catch (error) {
      if (error instanceof ApiError) throw error
      const code = (error as NodeJS.ErrnoException)?.code
      if (code !== 'ENOENT' || extname(relativePath)) throw new ApiError(404, 'not_found', 'asset not found')
      candidate = resolve(root, 'index.html')
      try {
        bytes = await this.readStaticFile(candidate)
      } catch (error) {
        if (error instanceof ApiError) throw error
        throw new ApiError(404, 'not_found', 'asset not found')
      }
    }

    if (bytes.length > this.maxStaticAssetBytes) throw new ApiError(413, 'payload_too_large', 'static asset exceeds the configured limit')
    const contentType = staticContentType(extname(candidate))
    response.statusCode = 200
    response.setHeader('Content-Type', contentType)
    response.setHeader('Content-Length', bytes.length)
    response.end(bytes)
  }

  private async readStaticFile(path: string): Promise<Buffer> {
    await assertNoSymlinkParents(path)
    const before = await lstat(path)
    if (!before.isFile() || before.isSymbolicLink()) throw new Error('static asset is not a regular file')
    const noFollow = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0
    const handle = await open(path, constants.O_RDONLY | noFollow)
    try {
      const opened = await handle.stat()
      const after = await lstat(path)
      if (!opened.isFile() || !after.isFile() || after.isSymbolicLink() ||
          (process.platform !== 'win32' && opened.ino !== 0 && (opened.ino !== after.ino || opened.dev !== after.dev))) {
        throw new Error('static asset changed while opening')
      }
      await assertNoSymlinkParents(path)
      if (opened.size > this.maxStaticAssetBytes) throw new ApiError(413, 'payload_too_large', 'static asset exceeds the configured limit')
      const buffer = Buffer.alloc(opened.size + 1)
      let total = 0
      while (total < buffer.length) {
        const { bytesRead } = await handle.read(buffer, total, buffer.length - total, total)
        if (bytesRead === 0) break
        total += bytesRead
      }
      const afterRead = await handle.stat()
      if (afterRead.size !== opened.size || total !== opened.size) throw new Error('static asset changed while reading')
      return buffer.subarray(0, total)
    } finally {
      await handle.close()
    }
  }

  private safeValue(value: unknown): unknown {
    const safe = sanitize(value)
    const redacted = this.options.redact ? this.options.redact(safe) : safe
    return sanitize(redacted)
  }

  private sendJson(response: ServerResponse, status: number, value: unknown): void {
    const body = Buffer.from(JSON.stringify(value), 'utf8')
    if (body.length > this.maxResponseBytes) {
      this.sendError(response, new ApiError(500, 'internal_error', 'response exceeds the configured limit'))
      return
    }
    response.statusCode = status
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    response.end(body)
  }

  private sendError(response: ServerResponse, error: unknown): void {
    if (response.headersSent || response.destroyed) {
      response.destroy()
      return
    }
    const known = error instanceof ApiError ? error : undefined
    const status = known?.status ?? 500
    const code = known?.code ?? 'internal_error'
    const message = known?.message ?? 'request could not be completed'
    const body = Buffer.from(JSON.stringify({ error: { code, message } }), 'utf8')
    response.statusCode = status
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    response.end(body.length <= this.maxResponseBytes ? body : '{"error":{"code":"internal_error","message":"request could not be completed"}}')
  }

  private setHeaders(response: ServerResponse): void {
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    response.setHeader('X-Frame-Options', 'DENY')
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  }
}

function parseReadQuery(search: string): Record<string, string> {
  if (!search) return {}
  if (Buffer.byteLength(search, 'utf8') > 2_048) throw new ApiError(400, 'invalid_request', 'query string exceeds the configured limit')
  const params = new URLSearchParams(search)
  const entries = [...params.entries()]
  if (entries.length > 8) throw new ApiError(400, 'invalid_request', 'too many query parameters')
  const result: Record<string, string> = Object.create(null)
  for (const [key, value] of entries) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(key) || Buffer.byteLength(value, 'utf8') > 1_024 || Object.hasOwn(result, key)) {
      throw new ApiError(400, 'invalid_request', 'query parameters are malformed or duplicated')
    }
    result[key] = value
  }
  return result
}

function boundedInteger(value: number | undefined, fallback: number, min: number, max: number, name: string): number {
  const result = value ?? fallback
  if (!Number.isSafeInteger(result) || result < min || result > max) {
    throw new RangeError(`local-api: ${name} must be an integer from ${min} to ${max}`)
  }
  return result
}

const SECRET_FIELD_NAMES = new Set([
  'secret', 'clientsecret', 'secretkey', 'token', 'sessiontoken', 'bearertoken',
  'authtoken', 'secrettoken', 'accesstoken', 'refreshtoken', 'password',
  'authorization', 'apikey', 'apisecret', 'privatekey', 'credential',
])

function sanitize(value: unknown, depth = 0, budget = { nodes: 0 }): unknown {
  budget.nodes++
  if (budget.nodes > 2_000 || depth > 8) return '[truncated]'
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value
  if (typeof value === 'string') return value.slice(0, 16_000)
  if (Array.isArray(value)) return value.slice(0, 100).map((item) => sanitize(item, depth + 1, budget))
  if (typeof value !== 'object') return undefined

  const output: Record<string, unknown> = Object.create(null)
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
    const normalizedKey = key.toLowerCase().replace(/[-_]/g, '')
    if (SECRET_FIELD_NAMES.has(normalizedKey)) continue
    output[key.slice(0, 128)] = sanitize(item, depth + 1, budget)
  }
  return output
}

function staticContentType(extension: string): string {
  switch (extension.toLowerCase()) {
    case '.html': return 'text/html; charset=utf-8'
    case '.js': case '.mjs': return 'text/javascript; charset=utf-8'
    case '.css': return 'text/css; charset=utf-8'
    case '.svg': return 'image/svg+xml'
    case '.png': return 'image/png'
    case '.jpg': case '.jpeg': return 'image/jpeg'
    case '.webp': return 'image/webp'
    case '.ico': return 'image/x-icon'
    case '.json': return 'application/json; charset=utf-8'
    case '.woff': return 'font/woff'
    case '.woff2': return 'font/woff2'
    default: return 'application/octet-stream'
  }
}

function validateRoutePaths(routes: Readonly<Record<string, unknown>> | undefined): void {
  if (!routes) return
  const reserved = new Set(['/api/v1/health', '/api/v1/capabilities', '/api/v1/session'])
  for (const route of Object.keys(routes)) {
    const parts = route.split('/')
    if (route.length > 128 || !route.startsWith('/api/v1/') || route.includes('?') || route.includes('#') || parts.slice(1).some((part) => !part || part === '.' || part === '..') || reserved.has(route)) {
      throw new RangeError(`local-api: invalid or reserved route path: ${route}`)
    }
  }
}
