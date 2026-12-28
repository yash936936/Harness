import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from 'cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionLog } from '../src/bundles/session-log/index.js'
import { EgressPolicy } from '../src/bundles/egress/index.js'
import { ToolRegistry } from '../src/bundles/tool-registry/index.js'
import { PolicyGates } from '../src/bundles/policy-gates/index.js'
import { SQLiteApprovalStore } from '../src/server/approval-store.js'
import { createApprovalContentReadRoutes, createApprovalMutationRoutes, createApprovalReadRoutes } from '../src/server/approval-routes.js'

const dirs: string[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-policy-inbox-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function boot(timeoutMs = 2_000) {
  const dir = temp()
  const ctx = new Context()
  await ctx.plugin(SessionLog, { memory: true })
  await ctx.plugin(EgressPolicy, { projectId: 'project-a' })
  await ctx.plugin(ToolRegistry)
  ctx.tools.register({
    name: 'write_file',
    description: 'write a file',
    actionClass: 'real-fs-write',
    inputSchema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' }, confidence: { type: 'number' } }, required: ['path', 'content', 'confidence'], additionalProperties: false },
    execute: () => 'written',
  })
  const store = new SQLiteApprovalStore(join(dir, 'state.sqlite'))
  await ctx.plugin(PolicyGates, {
    projectRoot: '/project',
    approvalTimeoutMs: timeoutMs,
    approvalStore: store,
    approvalProjectId: 'project-a',
    approvalOwnerId: 'process-a',
  })
  return { ctx, dir }
}

async function until(predicate: () => boolean, timeoutMs = 2_000) {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for approval')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

describe('durable PolicyGates approval integration', () => {
  it('persists the immutable approval before exposing it and resolves with compare-and-set', async () => {
    const { ctx } = await boot()
    const call = ctx.tools.call('write_file', { path: 'src/a.ts', content: 'x', confidence: 0.2 }, { sessionId: 'session-a' })
    await until(() => ctx.policy.pending().length === 1)
    const page = await ctx.policy.approvalPage()
    expect(page.items).toHaveLength(1)
    const approval = page.items[0]!
    expect(approval).toMatchObject({ status: 'pending', version: 1, request: { tool: 'write_file', sessionId: 'session-a' } })
    await expect(ctx.policy.resolvePersisted(approval.request.id, 2, { approve: true, by: 'owner' })).rejects.toThrow(/stale/)
    await ctx.policy.resolvePersisted(approval.request.id, approval.version, { approve: true, by: 'owner', note: 'reviewed' })
    await expect(call).resolves.toMatchObject({ ok: true })
    const events = await ctx.log.read('session-a')
    expect(events.map((event) => event.type)).toContain('approval.pending')
    expect(events.map((event) => event.type)).toContain('approval.resolved')
    await expect(ctx.policy.approvalPage()).resolves.toMatchObject({ items: [] })
  })

  it('denies an approval when its deadline expires and removes it from the active inbox', async () => {
    const { ctx, dir } = await boot(40)
    const call = ctx.tools.call('write_file', { path: 'src/a.ts', content: 'x', confidence: 0.2 }, { sessionId: 'session-a' })
    await expect(call).resolves.toMatchObject({ ok: false, errorKind: 'denied' })
    await expect(ctx.policy.approvalPage()).resolves.toMatchObject({ items: [] })
    const store = new SQLiteApprovalStore(join(dir, 'state.sqlite'))
    const page = await store.page('project-a', 'process-a', { status: 'expired' })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]!.status).toBe('expired')
  })

  it('serves only active approval snapshots and validates compare-and-set mutation DTOs', async () => {
    const { ctx } = await boot()
    const pending = ctx.tools.call('write_file', { path: 'src/a.ts', content: 'x', confidence: 0.2 }, { sessionId: 'session-a' })
    await until(() => ctx.policy.pending().length === 1)
    const read = createApprovalReadRoutes(ctx)['/api/v1/approvals']!
    const page = await read({ request: { method: 'GET', path: '/api/v1/approvals', query: { limit: '1' } } }) as { items: Array<Record<string, unknown>>; pendingCount: number }
    expect(page.items).toHaveLength(1)
    expect(page.pendingCount).toBe(1)
    expect(page.items[0]!.inputBytes).toBe(Buffer.byteLength(JSON.stringify({ path: 'src/a.ts', content: 'x', confidence: 0.2 }, null, 2), 'utf8'))
    expect(page.items[0]).not.toHaveProperty('input')
    await expect(read({ request: { method: 'GET', path: '/api/v1/approvals', query: { limit: '51' } } })).rejects.toMatchObject({ status: 400 })
    const id = String(page.items[0]!.id)
    const resolve = createApprovalMutationRoutes(ctx)['/api/v1/approvals/resolve']!
    expect(resolve.validate({ id, expectedVersion: 1, approve: false })).toBe(true)
    expect(resolve.validate({ id, expectedVersion: '1', approve: false })).toBe(false)
    expect(resolve.validate({ id, expectedVersion: 1, approve: false, actor: 'spoofed' })).toBe(false)
    await resolve.handle({ request: { method: 'POST', path: '/api/v1/approvals/resolve', body: { id, expectedVersion: 1, approve: false, note: 'denied' } } })
    await expect(pending).resolves.toMatchObject({ ok: false, errorKind: 'denied' })
    const history = createApprovalReadRoutes(ctx)['/api/v1/approvals/history']!
    await expect(history({ request: { method: 'GET', path: '/api/v1/approvals/history', query: { limit: '10' } } }))
      .resolves.toMatchObject({ items: [{ id, status: 'denied', decision: { by: 'local-user', approve: false } }] })
  })

  it('serves complete large approval snapshots in bounded redacted chunks only while pending', async () => {
    const { ctx } = await boot()
    const content = 'x'.repeat(90_000)
    const pending = ctx.tools.call('write_file', { path: 'src/large.ts', content, confidence: 0.2 }, { sessionId: 'session-large' })
    await until(() => ctx.policy.pending().length === 1)
    const id = ctx.policy.pending()[0]!.id
    const read = createApprovalContentReadRoutes(ctx)['/api/v1/approvals/content']!
    const first = await read({ request: { method: 'GET', path: '/api/v1/approvals/content', query: { id } } }) as {
      id: string; offsetBytes: number; totalBytes: number; sha256: string; chunks: string[]; nextOffsetBytes?: number
    }
    expect(first.id).toBe(id)
    expect(first.totalBytes).toBeGreaterThan(90_000)
    expect(first.chunks.every((chunk) => chunk.length <= 3_000)).toBe(true)
    expect(first.nextOffsetBytes).toBeGreaterThan(0)
    const second = await read({ request: { method: 'GET', path: '/api/v1/approvals/content', query: { id, offsetBytes: String(first.nextOffsetBytes) } } }) as {
      chunks: string[]; nextOffsetBytes?: number
    }
    expect(second.nextOffsetBytes).toBeUndefined()
    expect(first.chunks.join('') + second.chunks.join('')).toBe(JSON.stringify(ctx.policy.pending()[0]!.input))
    await ctx.policy.resolvePersisted(id, 1, { approve: false, by: 'owner' })
    await expect(read({ request: { method: 'GET', path: '/api/v1/approvals/content', query: { id } } })).rejects.toMatchObject({ status: 404 })
    await expect(pending).resolves.toMatchObject({ ok: false, errorKind: 'denied' })
  })

  it('does not allow the legacy synchronous resolver to bypass durable persistence', async () => {
    const { ctx } = await boot()
    const call = ctx.tools.call('write_file', { path: 'src/a.ts', content: 'x', confidence: 0.2 }, { sessionId: 'session-a' })
    await until(() => ctx.policy.pending().length === 1)
    const id = ctx.policy.pending()[0]!.id
    expect(() => ctx.policy.resolve(id, { approve: true, by: 'owner' })).toThrow(/resolvePersisted/)
    await ctx.policy.resolvePersisted(id, 1, { approve: false, by: 'owner' })
    await expect(call).resolves.toMatchObject({ ok: false, errorKind: 'denied' })
  })
})
