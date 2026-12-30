import type { ExternalMemoryAdapter, ExternalMemoryHit, ExternalMemorySearchResult, ExternalMemoryWriteInput, ExternalMemoryWriteResult } from './types.js'
import { ExternalMemoryError } from './types.js'

const DEFAULT_TIMEOUT_MS = 3_000
const MAX_RESPONSE_BYTES = 256 * 1024
const MAX_ITEMS = 20
const MAX_ITEM_CHARS = 1_000

export interface AGMRestConfig {
  readonly endpoint: string
  readonly apiKey: string
  readonly fetch?: typeof fetch
  readonly timeoutMs?: number
  readonly maxResponseBytes?: number
}

function loopbackUrl(value: string): URL {
  let url: URL
  try { url = new URL(value) } catch { throw new ExternalMemoryError('external memory: endpoint must be a valid URL') }
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new ExternalMemoryError('external memory: endpoint must be an http URL on the literal loopback address 127.0.0.1 or [::1], with no path, credentials, query or fragment')
  }
  return url
}

async function readBounded(response: Response, maxBytes: number): Promise<unknown> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {})
    throw new ExternalMemoryError('external memory: response exceeded the size limit')
  }
  if (!response.body) return {}
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      total += next.value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new ExternalMemoryError('external memory: response exceeded the size limit')
      }
      chunks.push(next.value)
    }
  } finally {
    reader.releaseLock()
  }
  const text = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8')
  try { return JSON.parse(text) as unknown } catch { throw new ExternalMemoryError('external memory: server returned invalid JSON') }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function validHit(value: unknown): value is ExternalMemoryHit {
  return record(value) && typeof value.id === 'string' && value.id.length > 0 && value.id.length <= 128 &&
    typeof value.text === 'string' && value.text.length <= MAX_ITEM_CHARS &&
    (value.kind === undefined || ['episode','fact','procedure'].includes(String(value.kind))) &&
    (value.source === undefined || (typeof value.source === 'string' && value.source.length <= 128)) &&
    (value.score === undefined || (typeof value.score === 'number' && Number.isFinite(value.score)))
}

/** AGM adapter. Redirects are rejected and every response is size-bounded before JSON parsing. */
export class AGMRestAdapter implements ExternalMemoryAdapter {
  private readonly base: URL
  private readonly fetcher: typeof fetch
  private readonly timeoutMs: number
  private readonly maxResponseBytes: number

  constructor(private readonly config: AGMRestConfig) {
    this.base = loopbackUrl(config.endpoint)
    if (typeof config.apiKey !== 'string' || config.apiKey.length < 8 || config.apiKey.length > 4096) throw new ExternalMemoryError('external memory: AGM API key is invalid')
    this.fetcher = config.fetch ?? fetch
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.maxResponseBytes = config.maxResponseBytes ?? MAX_RESPONSE_BYTES
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 100 || this.timeoutMs > 10_000) throw new ExternalMemoryError('external memory: timeout must be from 100 to 10000 ms')
    if (!Number.isSafeInteger(this.maxResponseBytes) || this.maxResponseBytes < 1024 || this.maxResponseBytes > 1024 * 1024) throw new ExternalMemoryError('external memory: response limit is invalid')
  }

  private async request(path: string, body?: unknown, signal?: AbortSignal): Promise<{ response: Response; data: unknown }> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('external memory request timed out')), this.timeoutMs)
    const abort = () => controller.abort(signal?.reason)
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    try {
      const response = await this.fetcher(new URL(path, this.base), {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          accept: 'application/json',
          'x-api-key': this.config.apiKey,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: controller.signal,
      })
      if (response.status >= 300 && response.status < 400) throw new ExternalMemoryError('external memory: redirects are not allowed')
      const data = response.status === 429 ? {} : await readBounded(response, this.maxResponseBytes)
      return { response, data }
    } catch (error) {
      if (error instanceof ExternalMemoryError) throw error
      if (controller.signal.aborted) throw new ExternalMemoryError('external memory: request timed out or was cancelled')
      throw new ExternalMemoryError('external memory: loopback request failed')
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
  }

  async health(signal?: AbortSignal): Promise<{ ok: boolean; detail?: string }> {
    const { response, data } = await this.request('/healthz', undefined, signal)
    if (!response.ok || !record(data) || data.status !== 'ok') return { ok: false, detail: 'AGM health check did not return status=ok' }
    return { ok: true }
  }

  async search(input: { query: string; k: number }, signal?: AbortSignal): Promise<ExternalMemorySearchResult> {
    if (typeof input.query !== 'string' || !input.query.trim() || input.query.length > 500 || !Number.isSafeInteger(input.k) || input.k < 1 || input.k > 8) {
      throw new ExternalMemoryError('external memory: invalid search request')
    }
    const { response, data } = await this.request('/v1/memory/retrieve', { query: input.query, k: input.k }, signal)
    if (response.status === 429) {
      const retryAfter = response.headers.get('retry-after')
      throw new ExternalMemoryError(`external memory: rate limited${retryAfter ? ` (retry after ${retryAfter.slice(0, 32)})` : ''}`)
    }
    if (!response.ok || !record(data) || !Array.isArray(data.items)) throw new ExternalMemoryError('external memory: AGM search failed')
    const items = data.items.slice(0, MAX_ITEMS)
    if (!items.every(validHit)) throw new ExternalMemoryError('external memory: AGM returned an invalid memory item')
    return { items, abstained: data.abstain === true }
  }

  async write(input: ExternalMemoryWriteInput, signal?: AbortSignal): Promise<ExternalMemoryWriteResult> {
    if (!input || !['episode','fact','procedure'].includes(input.kind) || typeof input.text !== 'string' || !input.text.trim() ||
        input.text.length > MAX_ITEM_CHARS || typeof input.idempotencyKey !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(input.idempotencyKey)) {
      throw new ExternalMemoryError('external memory: invalid write request')
    }
    const { response, data } = await this.request('/v1/memory', {
      kind: input.kind, text: input.text, ...(input.entity ? { entity: input.entity } : {}),
      ...(input.attribute ? { attribute: input.attribute } : {}), ...(input.value ? { value: input.value } : {}),
      idempotency_key: input.idempotencyKey,
    }, signal)
    if (response.status === 429) throw new ExternalMemoryError('external memory: rate limited')
    if (!response.ok || !record(data) || !['added','superseded','noop','contested','quarantined'].includes(String(data.status))) {
      throw new ExternalMemoryError('external memory: AGM write failed')
    }
    return { status: data.status as ExternalMemoryWriteResult['status'], ...(typeof data.id === 'string' && data.id.length <= 128 ? { id: data.id } : {}) }
  }
}
