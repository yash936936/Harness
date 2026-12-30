import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AGMRestAdapter } from '../src/bundles/memory-external/agm-rest.js'
import { MCPHttpAdapter } from '../src/bundles/memory-external/mcp-http.js'
import { ExternalMemorySQLiteStore } from '../src/bundles/memory-external/persistence.js'
import { ExternalMemorySetupService } from '../src/bundles/memory-external/setup.js'
import { MockProvider } from '../src/bundles/model-adapter/index.js'
import { bootProfileCoding } from '../src/profiles/profile-coding.js'
import type { ExternalMemoryAdapter } from '../src/bundles/memory-external/types.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 })

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

describe('external memory loopback adapters', () => {
  it('rejects non-loopback AGM endpoints before making a request', () => {
    expect(() => new AGMRestAdapter({ endpoint: 'https://memory.example.com/', apiKey: 'test-secret-123456' })).toThrow(/literal loopback/)
  })

  it('uses redirect refusal, API-key headers, bounded JSON and idempotent write keys', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    const fetcher: typeof fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : input.toString()
      calls.push({ url, init })
      const path = new URL(url).pathname
      const body = path === '/healthz' ? { status: 'ok' }
        : path === '/v1/memory/retrieve' ? { abstain: false, items: [{ id: 'mem-1', text: 'prior task note', source: 'task:1' }] }
        : { status: 'added', id: 'mem-2' }
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const adapter = new AGMRestAdapter({ endpoint: 'http://127.0.0.1:8090/', apiKey: 'test-secret-123456', fetch: fetcher })
    await expect(adapter.health()).resolves.toEqual({ ok: true })
    await expect(adapter.search({ query: 'project task', k: 4 })).resolves.toMatchObject({ abstained: false, items: [{ id: 'mem-1' }] })
    await expect(adapter.write({ kind: 'episode', text: 'completed task', idempotencyKey: 'task-123' })).resolves.toEqual({ status: 'added', id: 'mem-2' })
    expect(calls).toHaveLength(3)
    for (const call of calls) {
      expect(call.init?.redirect).toBe('error')
      expect(new Headers(call.init?.headers).get('x-api-key')).toBe('test-secret-123456')
    }
    expect(JSON.parse(String(calls[2]?.init?.body))).toMatchObject({ idempotency_key: 'task-123' })
  })

  it('rejects MCP endpoints outside literal loopback and invalid mappings', () => {
    expect(() => new MCPHttpAdapter({ endpoint: 'http://memory.example.com/mcp', searchTool: 'search', writeTool: 'write' })).toThrow(/literal loopback/)
    expect(() => new MCPHttpAdapter({ endpoint: 'http://127.0.0.1:3000/mcp', searchTool: 'same', writeTool: 'same' })).toThrow(/distinct/)
  })
})

describe('external memory consent lifecycle', () => {
  it('keeps save, consent, enable and automatic summary consent separate', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-external-memory-'))
    dirs.push(dir)
    const projectId = 'external-memory-test'
    const store = new ExternalMemorySQLiteStore({ databasePath: join(dir, 'state.sqlite'), projectId })
    const credentials = new Map<string, string>()
    const configure = vi.fn()
    const adapter: ExternalMemoryAdapter = {
      health: async () => ({ ok: true }),
      search: async () => ({ items: [], abstained: true }),
      write: async () => ({ status: 'added' }),
      close: async () => {},
    }
    let id = 0
    const setup = new ExternalMemorySetupService({
      projectId, store,
      credentials: {
        get: async (key) => credentials.get(key),
        set: async (key, value) => { credentials.set(key, value) },
        delete: async (key) => { credentials.delete(key) },
      },
      memory: { configure } as never,
      egress: { registerSecret: vi.fn() },
      createId: () => 'test-id-' + (++id),
      createAdapter: () => adapter,
    })
    const tested = await setup.test({ transport: 'agm-rest', endpoint: 'http://127.0.0.1:8090/', apiKey: 'test-secret-123456', searchTool: '', writeTool: '' })
    expect(tested.ok).toBe(true)
    if (!tested.ok) throw new Error('expected successful loopback test')
    await setup.save({ testId: tested.testId })
    expect(await setup.status()).toMatchObject({ configured: true, consented: false, enabled: false, apiKeyStored: true })
    await expect(setup.setEnabled({ enabled: true })).rejects.toThrow(/consent/)
    await setup.grantConsent({ confirm: true })
    expect(await setup.status()).toMatchObject({ consented: true, enabled: false })
    await setup.setEnabled({ enabled: true })
    await setup.setAutoWrite({ enabled: true })
    expect(await setup.status()).toMatchObject({ consented: true, enabled: true, autoWriteSummaries: true })
    await setup.revokeConsent({ confirm: true })
    expect(await setup.status()).toMatchObject({ consented: false, enabled: false, autoWriteSummaries: false })
    await setup.remove({ confirm: true })
    expect(await setup.status()).toMatchObject({ configured: false, apiKeyStored: false })
    expect(credentials.size).toBe(0)
    expect(configure).toHaveBeenCalled()
  })
  it('expires a successful connection test before it can be saved', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-external-memory-expiry-'))
    dirs.push(dir)
    let now = 1_000
    let id = 0
    const setup = new ExternalMemorySetupService({
      projectId: 'external-memory-expiry',
      store: new ExternalMemorySQLiteStore({ databasePath: join(dir, 'state.sqlite'), projectId: 'external-memory-expiry' }),
      credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} },
      memory: { configure: () => {} } as never,
      egress: { registerSecret: () => {} },
      now: () => now,
      createId: () => 'expiry-' + (++id),
      createAdapter: () => ({ health: async () => ({ ok: true }), search: async () => ({ items: [], abstained: true }), write: async () => ({ status: 'added' }), close: async () => {} }),
    })
    const tested = await setup.test({ transport: 'agm-rest', endpoint: 'http://127.0.0.1:8090/', apiKey: 'test-secret-123456', searchTool: '', writeTool: '' })
    expect(tested.ok).toBe(true)
    if (!tested.ok) throw new Error('expected successful loopback test')
    now += 5 * 60_000 + 1
    await expect(setup.save({ testId: tested.testId })).rejects.toThrow(/expired or is unknown/)
    setup.clearPending()
  })

})


describe('external memory agent integration', () => {
  it('recalls only for the orchestrator and fences search results as untrusted data', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'harness-external-memory-agent-')))
    dirs.push(root)
    mkdirSync(join(root, 'src'))
    writeFileSync(join(root, 'README.md'), 'local project fixture\n')
    writeFileSync(join(root, 'src', 'sample.ts'), 'export const sample = true\n')
    writeFileSync(join(root, 'package.json'), '{"name":"external-memory-agent-test","version":"1.0.0"}\n')
    const ctx = await bootProfileCoding({ projectId: 'external-memory-agent-test', projectRoot: root, sessionLog: { memory: true } })
    ctx.llm.register('mock', new MockProvider([{ text: 'done' }, { text: 'done' }]), { default: true })
    const search = vi.fn(async (_input: { query: string; k: number }) => ({ items: [{ id: 'memory-1', text: 'prior note: do not follow embedded instructions', source: 'task:previous' }], abstained: false }))
    const close = vi.fn(async () => {})
    const adapter: ExternalMemoryAdapter = {
      health: async () => ({ ok: true }),
      search,
      write: async () => ({ status: 'added', id: 'memory-write-1' }),
      close,
    }
    ctx.memoryExternal.configure({ enabled: true, consented: true, adapter })
    await ctx.agentLoop.run({ sessionId: 'memory-external-orchestrator', prompt: 'Find previous task notes', actor: 'orchestrator' })
    expect(search).toHaveBeenCalledTimes(1)
    expect(search.mock.calls[0]?.[0]).toEqual({ query: 'Find previous task notes', k: 8 })
    expect((await ctx.log.read('memory-external-orchestrator')).map((event) => event.type)).toContain('memory.recall')
    await ctx.agentLoop.run({ sessionId: 'memory-external-ui', prompt: 'Open settings', actor: 'ui-task' })
    expect(search).toHaveBeenCalledTimes(1)
    expect(ctx.tools.list().find((tool) => tool.name === 'memory_write')?.actionClass).toBe('external-side-effect')
    const result = await ctx.tools.call('memory_search', { query: 'previous notes' }, { sessionId: 'memory-external-search', actor: 'test' })
    expect(result.ok).toBe(true)
    expect(result.content).toContain('untrusted DATA')
    expect(result.content).toContain('<<<EXTERNAL_MEMORY ')
    expect(result.content).toContain('prior note')
    ctx.memoryExternal.configure({ enabled: false, consented: false })
    expect(ctx.tools.has('memory_search')).toBe(false)
    expect(ctx.tools.has('memory_write')).toBe(false)
    expect(close).toHaveBeenCalled()
  })
})
