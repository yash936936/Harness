import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { ExternalMemoryAdapter, ExternalMemorySearchResult, ExternalMemoryWriteInput, ExternalMemoryWriteResult } from './types.js'
import { ExternalMemoryError } from './types.js'

const MAX_RESPONSE_BYTES = 256 * 1024
const MAX_ITEMS = 20

export interface MCPHttpConfig {
  readonly endpoint: string
  readonly searchTool: string
  readonly writeTool: string
  readonly apiKey?: string
  readonly fetch?: typeof fetch
  readonly timeoutMs?: number
}

function endpointUrl(value: string): URL {
  let url: URL
  try { url = new URL(value) } catch { throw new ExternalMemoryError('external memory: MCP endpoint must be a valid URL') }
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash) {
    throw new ExternalMemoryError('external memory: MCP endpoint must use http on literal loopback 127.0.0.1 or [::1], without credentials, query or fragment')
  }
  return url
}

function boundedFetch(endpoint: URL, fetcher: typeof fetch, timeoutMs: number): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? new URL(input.url) : new URL(input.toString())
    if (url.origin !== endpoint.origin) throw new ExternalMemoryError('external memory: MCP request escaped its approved loopback origin')
    const controller = new AbortController()
    const abort = () => controller.abort(init?.signal?.reason)
    init?.signal?.addEventListener('abort', abort, { once: true })
    if (init?.signal?.aborted) abort()
    const timer = setTimeout(() => controller.abort(new Error('MCP request timed out')), timeoutMs)
    const cleanup = () => {
      clearTimeout(timer)
      init?.signal?.removeEventListener('abort', abort)
    }
    try {
      const response = await fetcher(input, { ...init, redirect: 'error', signal: controller.signal })
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => {})
        throw new ExternalMemoryError('external memory: MCP redirects are not allowed')
      }
      const declared = Number(response.headers.get('content-length'))
      if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
        await response.body?.cancel().catch(() => {})
        throw new ExternalMemoryError('external memory: MCP response exceeded the size limit')
      }
      if (!response.body || response.status === 204) { cleanup(); return response }
      const reader = response.body.getReader()
      let total = 0
      const stream = new ReadableStream<Uint8Array>({
        async pull(streamController) {
          try {
            const next = await reader.read()
            if (next.done) { cleanup(); reader.releaseLock(); streamController.close(); return }
            total += next.value.byteLength
            if (total > MAX_RESPONSE_BYTES) {
              await reader.cancel().catch(() => {})
              cleanup()
              streamController.error(new ExternalMemoryError('external memory: MCP response exceeded the size limit'))
              return
            }
            streamController.enqueue(next.value)
          } catch (error) { cleanup(); streamController.error(error) }
        },
        async cancel(reason) { cleanup(); await reader.cancel(reason).catch(() => {}) },
      })
      return new Response(stream, { status: response.status, statusText: response.statusText, headers: response.headers })
    } catch (error) {
      cleanup()
      if (controller.signal.aborted) throw new ExternalMemoryError('external memory: MCP request timed out or was cancelled')
      throw error
    }
  }
}

/** MCP adapter deliberately exposes only two mapped server tools. It never registers remote tools in ctx.tools. */
export class MCPHttpAdapter implements ExternalMemoryAdapter {
  private client?: Client
  private transport?: StreamableHTTPClientTransport
  private connecting?: Promise<void>
  private readonly url: URL
  private readonly timeoutMs: number

  constructor(private readonly config: MCPHttpConfig) {
    this.url = endpointUrl(config.endpoint)
    if (!/^[A-Za-z0-9_.-]{1,64}$/.test(config.searchTool) || !/^[A-Za-z0-9_.-]{1,64}$/.test(config.writeTool) || config.searchTool === config.writeTool) {
      throw new ExternalMemoryError('external memory: MCP search and write tool mappings must be distinct valid names')
    }
    if (config.apiKey !== undefined && (config.apiKey.length < 8 || config.apiKey.length > 4096)) throw new ExternalMemoryError('external memory: MCP credential is invalid')
    this.timeoutMs = config.timeoutMs ?? 3_000
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 100 || this.timeoutMs > 10_000) throw new ExternalMemoryError('external memory: timeout must be from 100 to 10000 ms')
  }

  private async connect(): Promise<Client> {
    if (this.client) return this.client
    if (!this.connecting) this.connecting = (async () => {
      const client = new Client({ name: 'harness-external-memory', version: '1.0.0' }, { listMaxPages: 4 })
      const transport = new StreamableHTTPClientTransport(this.url, {
        requestInit: { redirect: 'error', ...(this.config.apiKey ? { headers: { authorization: `Bearer ${this.config.apiKey}` } } : {}) },
        fetch: boundedFetch(this.url, this.config.fetch ?? fetch, this.timeoutMs),
      })
      try {
        await client.connect(transport)
        const listed = await client.listTools()
        const names = new Set(listed.tools.slice(0, 100).map((tool) => tool.name))
        if (listed.tools.length > 100 || !names.has(this.config.searchTool) || !names.has(this.config.writeTool)) {
          throw new ExternalMemoryError('external memory: mapped MCP tools were not found in the bounded tool list')
        }
        this.client = client
        this.transport = transport
      } catch (error) {
        await client.close().catch(() => {})
        throw error instanceof ExternalMemoryError ? error : new ExternalMemoryError('external memory: MCP connection or tool discovery failed')
      }
    })()
    try { await this.connecting } finally { this.connecting = undefined }
    if (!this.client) throw new ExternalMemoryError('external memory: MCP client did not connect')
    return this.client
  }

  private async call(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    const client = await this.connect()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    const abort = () => controller.abort(signal?.reason)
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    try {
      const result = await client.callTool({ name, arguments: args }, { signal: controller.signal })
      if (result.isError) throw new ExternalMemoryError('external memory: mapped MCP tool returned an error')
      if (result.structuredContent !== undefined) return result.structuredContent
      const text = result.content?.filter((item) => item.type === 'text').map((item) => item.text).join('\n') ?? ''
      if (text.length > MAX_RESPONSE_BYTES) throw new ExternalMemoryError('external memory: MCP tool output exceeded the size limit')
      try { return JSON.parse(text) as unknown } catch { return { text } }
    } catch (error) {
      if (error instanceof ExternalMemoryError) throw error
      throw new ExternalMemoryError(controller.signal.aborted ? 'external memory: MCP call timed out or was cancelled' : 'external memory: MCP call failed')
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
    }
  }

  async health(_signal?: AbortSignal): Promise<{ ok: boolean; detail?: string }> {
    try { await this.connect(); return { ok: true } }
    catch (error) { return { ok: false, detail: error instanceof Error ? error.message : 'MCP connection failed' } }
  }

  async search(input: { query: string; k: number }, signal?: AbortSignal): Promise<ExternalMemorySearchResult> {
    if (typeof input.query !== 'string' || !input.query.trim() || input.query.length > 500 || !Number.isSafeInteger(input.k) || input.k < 1 || input.k > 8) {
      throw new ExternalMemoryError('external memory: invalid search request')
    }
    const raw = await this.call(this.config.searchTool, { query: input.query, k: input.k }, signal)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ExternalMemoryError('external memory: MCP search returned invalid data')
    const value = raw as Record<string, unknown>
    const items = Array.isArray(value.items) ? value.items.slice(0, MAX_ITEMS) : []
    if (!items.every((item) => !!item && typeof item === 'object' && typeof (item as any).id === 'string' &&
        typeof (item as any).text === 'string' && (item as any).text.length <= 1_000 && (item as any).id.length <= 128 && ((item as any).source === undefined || (typeof (item as any).source === 'string' && (item as any).source.length <= 128)))) {
      throw new ExternalMemoryError('external memory: MCP search returned invalid items')
    }
    return { items: items as ExternalMemorySearchResult['items'], abstained: value.abstain === true || value.abstained === true }
  }

  async write(input: ExternalMemoryWriteInput, signal?: AbortSignal): Promise<ExternalMemoryWriteResult> {
    const raw = await this.call(this.config.writeTool, {
      kind: input.kind, text: input.text, ...(input.entity ? { entity: input.entity } : {}),
      ...(input.attribute ? { attribute: input.attribute } : {}), ...(input.value ? { value: input.value } : {}),
      idempotency_key: input.idempotencyKey,
    }, signal)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !['added','superseded','noop','contested','quarantined'].includes(String((raw as any).status))) {
      throw new ExternalMemoryError('external memory: MCP write returned invalid data')
    }
    return { status: (raw as any).status as ExternalMemoryWriteResult['status'], ...(typeof (raw as any).id === 'string' ? { id: (raw as any).id.slice(0, 128) } : {}) }
  }

  async close(): Promise<void> {
    const client = this.client
    this.client = undefined
    this.transport = undefined
    if (client) await client.close().catch(() => {})
  }
}
