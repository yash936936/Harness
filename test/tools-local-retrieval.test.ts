import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from 'cordis'
import { AgentLoop } from '../src/bundles/agent-loop/index.js'
import { EgressPolicy } from '../src/bundles/egress/index.js'
import { LLMService, MockProvider, type ProviderRequest } from '../src/bundles/model-adapter/index.js'
import { LocalTools } from '../src/bundles/tools-local/index.js'
import { Sandbox } from '../src/bundles/sandbox/index.js'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionLog } from '../src/bundles/session-log/index.js'
import { ToolRegistry } from '../src/bundles/tool-registry/index.js'

const roots: string[] = []
function temp(): string {
  const root = mkdtempSync(join(tmpdir(), 'harness-local-retrieval-'))
  roots.push(root)
  return root
}
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

async function boot(root: string) {
  const ctx = new Context()
  await ctx.plugin(SessionLog, { memory: true })
  await ctx.plugin(ToolRegistry)
  await ctx.plugin(EgressPolicy, { projectId: 'retrieval-agent-test' })
  await ctx.plugin(Sandbox)
  await ctx.plugin(LocalTools, { root, enableCommand: false, enableRetrieval: true })
  return ctx
}

describe('in-process project retrieval', () => {
  it('lists regular project files while excluding secret, internal, vendor and symbolic-link paths', async () => {
    const root = temp()
    mkdirSync(join(root, 'src'), { recursive: true })
    mkdirSync(join(root, '.harness'), { recursive: true })
    mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true })
    writeFileSync(join(root, 'src', 'app.ts'), 'export const safe = true')
    writeFileSync(join(root, 'src', 'CaseSensitive.ts'), 'export const CaseOnlyTerm = true')
    writeFileSync(join(root, '.env'), 'API_KEY=never-show')
    writeFileSync(join(root, '.harness', 'state.sqlite'), 'private')
    writeFileSync(join(root, 'node_modules', 'pkg', 'index.js'), 'vendor')
    const outside = temp()
    writeFileSync(join(outside, 'outside.ts'), 'outside')
    let linked = false
    try { symlinkSync(join(outside, 'outside.ts'), join(root, 'src', 'linked.ts')); linked = true } catch { /* Windows runners may not grant symlink creation. */ }
    const ctx = await boot(root)
    const result = await ctx.tools.call('list_code_files', {}, { sessionId: 'list' })
    expect(result.ok).toBe(true)
    expect(result.content).toContain('src/app.ts')
    expect(result.content).toContain('src/CaseSensitive.ts')
    expect(result.content).not.toContain('.env')
    expect(result.content).not.toContain('.harness')
    expect(result.content).not.toContain('node_modules')
    if (linked) expect(result.content).not.toContain('linked.ts')
    expect(result.content).not.toContain('outside.ts')
  })

  it('searches bounded text in-process and returns line-numbered untrusted-data fences', async () => {
    const root = temp()
    mkdirSync(join(root, 'src'), { recursive: true })
    writeFileSync(join(root, 'src', 'billing.ts'), 'export function chargeInvoice() {\n  return retryPayment()\n}\n')
    writeFileSync(join(root, '.env'), 'retryPayment=sk-live-secret')
    const ctx = await boot(root)
    const result = await ctx.tools.call('search_code', { query: 'charge invoice retry payment' }, { sessionId: 'search' })
    expect(result.ok).toBe(true)
    expect(result.content).toContain('src/billing.ts')
    expect(result.content).toContain('2|   return retryPayment()')
    expect(result.content).toContain('DATA from project files')
    expect(result.content).toMatch(/<<<CODE [0-9a-f]{12}/)
    expect(result.content).toMatch(/<<<END [0-9a-f]{12}>>>/)
    expect(result.content).not.toContain('sk-live-secret')
  })

  it('keeps traversal bounded on a 10,000-file secret-only project', async () => {
    const root = temp()
    for (let index = 0; index < 10_001; index++) {
      writeFileSync(join(root, '.env.' + String(index).padStart(5, '0')), '')
    }
    const ctx = await boot(root)
    const result = await ctx.tools.call('list_code_files', {}, { sessionId: 'large-secret-project' })
    expect(result.ok).toBe(true)
    expect(result.content).toContain('scan is incomplete')
    expect(result.content.length).toBeLessThanOrEqual(12_000)
    expect(result.content).not.toContain('.env.')
  }, 30_000)

  it('preserves case-sensitive paths returned by search', async () => {
    const root = temp()
    mkdirSync(join(root, 'src'), { recursive: true })
    writeFileSync(join(root, 'src', 'CaseSensitive.ts'), 'export const CaseOnlyTerm = true')
    const ctx = await boot(root)
    const result = await ctx.tools.call('search_code', { query: 'CaseOnlyTerm' }, { sessionId: 'case-search' })
    expect(result.ok).toBe(true)
    expect(result.content).toContain('src/CaseSensitive.ts')
  })

  it('rejects paths outside the pinned project and invalid queries', async () => {
    const root = temp()
    writeFileSync(join(root, 'README.md'), 'project')
    const ctx = await boot(root)
    const outside = await ctx.tools.call('list_code_files', { path: '..' }, { sessionId: 'outside' })
    expect(outside.ok).toBe(false)
    expect(outside.content).toMatch(/outside the project|outside the project root/)
    const invalid = await ctx.tools.call('search_code', { query: 'the and is' }, { sessionId: 'invalid' })
    expect(invalid.ok).toBe(false)
    expect(invalid.content).toContain('no searchable terms')
  })

  it('lets an agent discover an unknown path, read it, and edit the discovered file', async () => {
    const root = temp()
    mkdirSync(join(root, 'src'), { recursive: true })
    writeFileSync(join(root, 'src', 'hidden.ts'), 'export function calculate() {\n  return 1 + 1\n}\n')
    const ctx = new Context()
    await ctx.plugin(SessionLog, { memory: true })
        await ctx.plugin(ToolRegistry)
    await ctx.plugin(LLMService, {})
    await ctx.plugin(Sandbox)
    await ctx.plugin(LocalTools, { root, enableCommand: false, enableRetrieval: true })
    let callIndex = 0
    const call = (name: string, input: Record<string, unknown>) => {
      const id = 'call-' + (++callIndex)
      return { toolCalls: [{ id, name, input }], content: [{ type: 'tool_use' as const, id, name, input }] }
    }
    const scripted = (request: ProviderRequest) => {
      const results = request.messages.flatMap((message) =>
        Array.isArray(message.content) ? message.content.filter((block) => block.type === 'tool_result').map((block) => block.content) : [],
      )
      if (!results.length) return call('search_code', { query: 'return 1 + 1' })
      const discoveredPath = String(results[0] ?? '').match(/<<<CODE [0-9a-f]{12} #1 ([^>]+)>>>/)?.[1]
      if (results.length === 1) {
        if (!discoveredPath) return { text: 'No source file was discovered.' }
        return call('read_file', { path: discoveredPath })
      }
      if (results.length === 2) {
        if (!discoveredPath) return { text: 'No source file was discovered.' }
        return call('edit_file', { path: discoveredPath, old_string: 'return 1 + 1', new_string: 'return 1 + 2', confidence: 1 })
      }
      return { text: 'Updated the discovered function.' }
    }
    ctx.llm.register('mock', new MockProvider(scripted), { default: true })
    await ctx.plugin(AgentLoop, { maxSteps: 5 })
    const result = await ctx.agentLoop.run({
      sessionId: 'discover-edit',
      prompt: 'Find the source file containing a function that returns 1 + 1 and change it to return 1 + 2. Discover the path; do not assume it.',
      tools: ['search_code', 'read_file', 'edit_file'],
    })
    expect(result.stopReason).toBe('done')
    expect(readFileSync(join(root, 'src', 'hidden.ts'), 'utf8')).toContain('return 1 + 2')
    const calls = (await ctx.log.read('discover-edit')).filter((event) => event.type === 'tool.call').map((event) => (event.data as any).name)
    expect(calls).toEqual(['search_code', 'read_file', 'edit_file'])
  })

  it('keeps both discovery tools read-only and does not require a subprocess service', async () => {
    const root = temp()
    const ctx = await boot(root)
    expect(ctx.subprocess).toBeUndefined()
    expect(ctx.tools.list().map((tool) => [tool.name, tool.actionClass]).sort()).toEqual([
      ['edit_file', 'real-fs-write'],
      ['list_code_files', 'read-only'],
      ['read_file', 'read-only'],
      ['search_code', 'read-only'],
      ['write_file', 'real-fs-write'],
    ])
  })
})
