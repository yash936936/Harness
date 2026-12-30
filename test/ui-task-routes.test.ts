import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from 'cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { SQLiteTaskStore } from '../src/server/task-store.js'
import { SQLiteSessionIndexStore } from '../src/server/session-index-store.js'
import { createTaskMutationRoutes, createTaskReadRoutes, reconcileSessionIndex, summarizeTaskSessionEvent } from '../src/server/task-routes.js'

const dirs: string[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-task-routes-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function until(predicate: () => Promise<boolean>, timeoutMs = 10_000) {
  const started = Date.now()
  while (!(await predicate())) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for task state')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function fakeContext(
  plan: (signal?: AbortSignal) => Promise<unknown> = async () => ({ plan: { task: 'x', subtasks: [] }, attempts: 1 }),
  hooks: {
    readRange?: (...args: unknown[]) => Promise<any[]>
    onPlan?: (options: any) => void
    onExecute?: (options: any) => void
  } = {},
) {
  let session = 0
  const logs: unknown[] = []
  const ctx = {
    log: {
      create: () => `session-${++session}`,
      append: async (...args: unknown[]) => { logs.push(args) },
      readRange: async (...args: unknown[]) => hooks.readRange ? hooks.readRange(...args) : [],
    },
    llm: { has: (provider: string) => provider === 'mock' },
    egress: { redactValue: (value: unknown) => value },
    tools: { list: () => [{ name: 'write_file' }] },
    orchestrator: {
      plan: async (options: { signal?: AbortSignal; context?: string }) => { hooks.onPlan?.(options); return plan(options.signal) },
      execute: async (_plan: unknown, options: { context?: string }) => {
        hooks.onExecute?.(options)
        return { status: 'completed', aborted: false, audit: { complete: true, missing: [] }, outputs: { step1: 'completed' }, subtasks: [] }
      },
    },
  }
  return { ctx: ctx as unknown as Context, logs }
}

describe('task API routes', () => {
  it('serves full task diffs through bounded authenticated route pages', async () => {
    const store = new SQLiteTaskStore(join(temp(), 'tasks.sqlite'))
    const sessions = new SQLiteSessionIndexStore(join(temp(), 'sessions.sqlite'))
    const task = (await store.create({
      projectId: 'project-a', sessionId: 'session-diff', idempotencyKey: 'diff-route',
      prompt: 'edit file', provider: 'mock',
    })).task
    const diff = `--- a/a.ts\\n+++ b/a.ts\\n-old\\n+new\\n`.repeat(40)
    const summary = {
      path: 'a.ts', operation: 'edit', beforeSha256: 'a'.repeat(64), afterSha256: 'b'.repeat(64),
      beforeBytes: 4, afterBytes: 3, diffPreview: diff.slice(0, 350), diffPreviewTruncated: true,
      diffBytes: Buffer.byteLength(diff, 'utf8'), diffTruncated: false,
    }
    await store.appendTimelineEvent('project-a', {
      sessionId: task.sessionId, seq: 1, ts: new Date().toISOString(), type: 'file.change',
    }, summary, diff)
    const route = createTaskReadRoutes(fakeContext().ctx, store, 'project-a', sessions)['/api/v1/tasks/diff']!
    const page = await route({ request: { method: 'GET', path: '/api/v1/tasks/diff', query: { taskId: task.id, seq: '1', offsetBytes: '0', limitBytes: '128' } } } as any)
    expect(page).toMatchObject({ taskId: task.id, seq: 1, offsetBytes: 0, totalBytes: Buffer.byteLength(diff), sha256: expect.any(String) })
    expect(Array.isArray((page as any).chunks)).toBe(true)
    expect((page as any).chunks.join('')).toBe(diff.slice(0, 128))
  })

  it('projects only safe metadata into the task timeline, never tool inputs or outputs', () => {
    const call = summarizeTaskSessionEvent({
      seq: 4, ts: new Date().toISOString(), sessionId: 'session-a', type: 'tool.call',
      data: { name: 'write_file', input: { path: 'secret.txt', content: 'private payload', token: 'secret' } },
    })
    expect(call).toEqual({ name: 'write_file' })
    expect(JSON.stringify(call)).not.toContain('private payload')
    expect(JSON.stringify(call)).not.toContain('secret')
    expect(summarizeTaskSessionEvent({
      seq: 6, ts: new Date().toISOString(), sessionId: 'session-a', type: 'future.event',
      data: { token: 'never copied', arbitrary: ['private'] },
    })).toEqual({})
    const approval = summarizeTaskSessionEvent({
      seq: 5, ts: new Date().toISOString(), sessionId: 'session-a', type: 'approval.pending',
      data: { id: 'ap-1', tool: 'write_file', class: 'real-fs-write', reason: 'review', input: { content: 'private payload' } },
    })
    expect(approval).toEqual({ id: 'ap-1', tool: 'write_file', class: 'real-fs-write', reason: 'review' })
    const change = summarizeTaskSessionEvent({
      seq: 7, ts: new Date().toISOString(), sessionId: 'session-a', type: 'file.change',
      data: {
        path: 'src/a.ts', operation: 'edit', beforeSha256: 'a'.repeat(64), afterSha256: 'b'.repeat(64),
        beforeBytes: 12, afterBytes: 13, diff: '--- a/src/a.ts\\n+++ b/src/a.ts\\n-old\\n+new', diffTruncated: false,
        before: 'private content must not be copied', after: 'also private',
      },
    })
    expect(change).toMatchObject({ path: 'src/a.ts', operation: 'edit', beforeSha256: 'a'.repeat(64), afterSha256: 'b'.repeat(64), diffTruncated: false })
    expect(change.diffPreview).toContain('-old')
    expect(JSON.stringify(change)).not.toContain('private content')
  })

  it('validates exact create DTOs, executes through the orchestrator, and exposes durable task pages', async () => {
    const path = join(temp(), 'state.sqlite')
    const store = new SQLiteTaskStore(path)
    const sessions = new SQLiteSessionIndexStore(path)
    const { ctx } = fakeContext()
    const controllers = new Map<string, AbortController>()
    const activeRuns = new Set<Promise<void>>()
    const routes = createTaskMutationRoutes(ctx, store, 'project-a', controllers, sessions, activeRuns)
    const create = routes['/api/v1/tasks/create']!
    expect(create.validate({ prompt: 'Inspect the code', idempotencyKey: 'request-1' })).toBe(true)
    expect(create.validate({ prompt: 'Inspect the code', idempotencyKey: 'request-1', arbitraryTool: 'run_command' })).toBe(false)
    const longPrompt = 'p'.repeat(5_000)
    const response = await create.handle({ request: { method: 'POST', path: '/api/v1/tasks/create', body: { prompt: longPrompt, idempotencyKey: 'request-1', provider: 'mock' } } }) as { task: { id: string; status: string; prompt: string; promptTruncated: boolean }; created: boolean }
    expect(response).toMatchObject({ created: true, task: { status: 'queued', promptTruncated: true } })
    expect(response.task.prompt).toHaveLength(256)
    expect(activeRuns.size).toBe(1)
    await until(async () => (await store.get('project-a', response.task.id))?.status === 'completed')
    await until(async () => activeRuns.size === 0)
    await expect(store.get('project-a', response.task.id)).resolves.toMatchObject({ status: 'completed', result: 'step1: completed' })
    const reads = createTaskReadRoutes(ctx, store, 'project-a', sessions)
    await expect(reads['/api/v1/tasks']!({ request: { method: 'GET', path: '/api/v1/tasks', query: { limit: '10' } } }))
      .resolves.toMatchObject({ items: [{ id: response.task.id, status: 'completed' }] })
    await expect(reads['/api/v1/tasks/detail']!({ request: { method: 'GET', path: '/api/v1/tasks/detail', query: { id: response.task.id } } }))
      .resolves.toMatchObject({ task: { id: response.task.id } })
  })

  it('keeps 100 long Hindi task previews below the response cap and returns full detail', async () => {
    const path = join(temp(), 'state.sqlite')
    const store = new SQLiteTaskStore(path)
    const sessions = new SQLiteSessionIndexStore(path)
    const prompt = 'हिंदी कार्य विवरण '.repeat(700)
    const result = 'परिणाम विवरण '.repeat(700)
    const ids: string[] = []
    for (let index = 0; index < 100; index++) {
      const created = await store.create({
        projectId: 'project-a', sessionId: `hindi-session-${index}`,
        idempotencyKey: `hindi-task-${index}`, prompt,
      })
      const running = await store.transition({ projectId: 'project-a', taskId: created.task.id, expectedVersion: 1, to: 'running' })
      await store.transition({ projectId: 'project-a', taskId: created.task.id, expectedVersion: running.version, to: 'completed', result })
      ids.push(created.task.id)
    }
    const reads = createTaskReadRoutes(fakeContext().ctx, store, 'project-a', sessions)
    const page = await reads['/api/v1/tasks']!({ request: { method: 'GET', path: '/api/v1/tasks', query: { limit: '50' } } }) as { items: Array<{ id: string; prompt: string; result?: string; promptTruncated?: boolean; resultTruncated?: boolean }>; nextCursor?: string }
    expect(page.items).toHaveLength(50)
    expect(page.items.every((task) => task.prompt.length <= 256 && task.promptTruncated)).toBe(true)
    expect(page.items.every((task) => (task.result?.length ?? 0) <= 256 && task.resultTruncated)).toBe(true)
    expect(Buffer.byteLength(JSON.stringify(page), 'utf8')).toBeLessThan(256 * 1024)
    expect(page.nextCursor).toBeTruthy()
    const secondPage = await reads['/api/v1/tasks']!({ request: { method: 'GET', path: '/api/v1/tasks', query: { limit: '50', cursor: page.nextCursor! } } }) as { items: Array<{ prompt: string; result?: string; promptTruncated?: boolean; resultTruncated?: boolean }> }
    expect(secondPage.items).toHaveLength(50)
    expect(secondPage.items.every((task) => task.prompt.length <= 256 && task.promptTruncated && (task.result?.length ?? 0) <= 256 && task.resultTruncated)).toBe(true)
    expect(Buffer.byteLength(JSON.stringify(secondPage), 'utf8')).toBeLessThan(256 * 1024)
    const detail = await reads['/api/v1/tasks/detail']!({ request: { method: 'GET', path: '/api/v1/tasks/detail', query: { id: ids[0]! } } }) as { task: { prompt: string; result?: string; promptTruncated?: boolean; resultTruncated?: boolean } }
    expect(detail.task.prompt).toBe(prompt)
    expect(detail.task.result).toBe(result)
    expect(detail.task.promptTruncated).toBe(false)
    expect(detail.task.resultTruncated).toBe(false)
  }, 30_000)

  it('queues project tasks and runs only one orchestrator task at a time', async () => {
    const path = join(temp(), 'state.sqlite')
    const store = new SQLiteTaskStore(path)
    const sessions = new SQLiteSessionIndexStore(path)
    let planCalls = 0
    let releaseFirst: () => void = () => {}
    let markFirstStarted: () => void = () => {}
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
    const firstStarted = new Promise<void>((resolve) => { markFirstStarted = resolve })
    const { ctx } = fakeContext(async () => {
      planCalls++
      if (planCalls === 1) { markFirstStarted(); await firstGate }
      return { plan: { task: 'x', subtasks: [] }, attempts: 1 }
    })
    const activeRuns = new Set<Promise<void>>()
    const create = createTaskMutationRoutes(ctx, store, 'project-a', new Map(), sessions, activeRuns)['/api/v1/tasks/create']!
    const first = await create.handle({ request: { method: 'POST', path: '/api/v1/tasks/create', body: {
      prompt: 'First task', idempotencyKey: 'queue-first',
    } } }) as { task: { id: string; status: string } }
    await firstStarted
    const second = await create.handle({ request: { method: 'POST', path: '/api/v1/tasks/create', body: {
      prompt: 'Second task', idempotencyKey: 'queue-second',
    } } }) as { task: { id: string; status: string } }
    expect(first.task.status).toBe('queued')
    expect(second.task.status).toBe('queued')
    expect(planCalls).toBe(1)
    expect(activeRuns.size).toBe(1)
    releaseFirst()
    await until(async () => (await store.get('project-a', first.task.id))?.status === 'completed')
    await until(async () => (await store.get('project-a', second.task.id))?.status === 'completed')
    await until(async () => activeRuns.size === 0)
    expect(planCalls).toBe(2)
  })

  it('does not dispatch queued tasks after shutdown begins', async () => {
    const path = join(temp(), 'state.sqlite')
    const store = new SQLiteTaskStore(path)
    const sessions = new SQLiteSessionIndexStore(path)
    let planCalls = 0
    let releaseFirst: () => void = () => {}
    let markFirstStarted: () => void = () => {}
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve })
    const firstStarted = new Promise<void>((resolve) => { markFirstStarted = resolve })
    const { ctx } = fakeContext(async () => {
      planCalls++
      if (planCalls === 1) { markFirstStarted(); await firstGate }
      return { plan: { task: 'x', subtasks: [] }, attempts: 1 }
    })
    const activeRuns = new Set<Promise<void>>()
    const runtime = { accepting: true, activeCreations: 0, waiters: new Set<() => void>() }
    const create = createTaskMutationRoutes(ctx, store, 'project-a', new Map(), sessions, activeRuns, runtime)['/api/v1/tasks/create']!
    const first = await create.handle({ request: { method: 'POST', path: '/api/v1/tasks/create', body: {
      prompt: 'First task', idempotencyKey: 'shutdown-first',
    } } }) as { task: { id: string } }
    await firstStarted
    const second = await create.handle({ request: { method: 'POST', path: '/api/v1/tasks/create', body: {
      prompt: 'Queued task', idempotencyKey: 'shutdown-second',
    } } }) as { task: { id: string } }
    runtime.accepting = false
    releaseFirst()
    await until(async () => (await store.get('project-a', first.task.id))?.status === 'completed')
    await until(async () => activeRuns.size === 0)
    expect(planCalls).toBe(1)
    expect((await store.get('project-a', second.task.id))?.status).toBe('queued')
    await store.recoverInterrupted('project-a')
    expect((await store.get('project-a', second.task.id))?.status).toBe('interrupted')
  })

  it('serves full task diffs in bounded chunks through the authenticated read route', async () => {
    const path = join(temp(), 'state.sqlite')
    const store = new SQLiteTaskStore(path)
    const sessions = new SQLiteSessionIndexStore(path)
    const created = await store.create({
      projectId: 'project-a', sessionId: 'session-diff', idempotencyKey: 'diff-task',
      prompt: 'Review a changed file',
    })
    const diff = 'x'.repeat(9_000)
    await store.appendTimelineEvent('project-a', {
      sessionId: 'session-diff', seq: 1, ts: new Date().toISOString(), type: 'file.change',
    }, {
      path: 'src/change.ts', operation: 'edit', beforeSha256: 'a'.repeat(64), afterSha256: 'b'.repeat(64),
      beforeBytes: 10, afterBytes: 11, diffBytes: Buffer.byteLength(diff, 'utf8'),
    }, diff)
    const { ctx } = fakeContext()
    const route = createTaskReadRoutes(ctx, store, 'project-a', sessions)['/api/v1/tasks/diff']!
    const page = await route({ request: {
      method: 'GET', path: '/api/v1/tasks/diff',
      query: { taskId: created.task.id, seq: '1' },
    } }) as { chunks: string[]; totalBytes: number; sha256: string; offsetBytes: number }
    expect(page.offsetBytes).toBe(0)
    expect(page.totalBytes).toBe(9_000)
    expect(page.chunks.join('')).toBe(diff)
    expect(page.chunks.every((chunk) => chunk.length <= 3_000)).toBe(true)
    expect(page).not.toHaveProperty('content')
    await expect(route({ request: {
      method: 'GET', path: '/api/v1/tasks/diff',
      query: { taskId: created.task.id, seq: 'not-a-number' },
    } })).rejects.toMatchObject({ status: 400 })
  })

  it('allows sequential tasks in one session and carries bounded prior prompts/results into planner and agents', async () => {
    const path = join(temp(), 'state.sqlite')
    const store = new SQLiteTaskStore(path)
    const sessions = new SQLiteSessionIndexStore(path)
    const sessionId = '11111111-1111-4111-8111-111111111111'
    await sessions.append('project-a', {
      sessionId, seq: 1, ts: new Date().toISOString(), type: 'session.created', data: {},
    }, {})
    const plans: any[] = []
    const executions: any[] = []
    const { ctx } = fakeContext(undefined, { onPlan: (options) => plans.push(options), onExecute: (options) => executions.push(options) })
    const create = createTaskMutationRoutes(ctx, store, 'project-a', new Map(), sessions)['/api/v1/tasks/create']!
    const first = await create.handle({ request: { method: 'POST', path: '/api/v1/tasks/create', body: {
      prompt: 'Find parseConfig and explain its return value', idempotencyKey: 'continue-1', sessionId,
    } } }) as { task: { id: string; sessionId: string } }
    await until(async () => (await store.get('project-a', first.task.id))?.status === 'completed')
    const second = await create.handle({ request: { method: 'POST', path: '/api/v1/tasks/create', body: {
      prompt: 'Rename that function', idempotencyKey: 'continue-2', sessionId,
    } } }) as { task: { id: string; sessionId: string } }
    await until(async () => (await store.get('project-a', second.task.id))?.status === 'completed')
    expect(second.task.sessionId).toBe(sessionId)
    expect(plans[1].context).toContain('Find parseConfig and explain its return value')
    expect(plans[1].context).toContain('step1: completed')
    expect(executions[1].context).toBe(plans[1].context)
    await expect(store.page('project-a', { limit: 10 })).resolves.toMatchObject({ items: expect.arrayContaining([
      expect.objectContaining({ id: first.task.id, status: 'completed' }),
      expect.objectContaining({ id: second.task.id, status: 'completed' }),
    ]) })
  })

  it('carries source-session task history into a fork, bounded at the selected source sequence', async () => {
    const path = join(temp(), 'state.sqlite')
    const store = new SQLiteTaskStore(path)
    const sessions = new SQLiteSessionIndexStore(path)
    const sourceSession = 'source-session'
    const childSession = '22222222-2222-4222-8222-222222222222'
    const prior = await store.create({
      projectId: 'project-a', sessionId: sourceSession, idempotencyKey: 'source-task',
      prompt: 'Locate parseConfig in src/config.ts',
    })
    await store.appendTimelineEvent('project-a', { sessionId: sourceSession, seq: 1, ts: prior.task.createdAt, type: 'task.started' }, { taskId: prior.task.id })
    const running = await store.transition({ projectId: 'project-a', taskId: prior.task.id, expectedVersion: 1, to: 'running' })
    await store.transition({ projectId: 'project-a', taskId: prior.task.id, expectedVersion: running.version, to: 'completed', result: 'parseConfig returns a validated configuration object' })
    await store.appendTimelineEvent('project-a', { sessionId: sourceSession, seq: 2, ts: new Date().toISOString(), type: 'task.completed' }, { taskId: prior.task.id })
    await expect(store.recentForSession('project-a', sourceSession, 'fork-exclude', 5, 1)).resolves.toEqual([])
    await sessions.append('project-a', {
      sessionId: childSession, seq: 1, ts: new Date().toISOString(), type: 'session.fork', data: { fromSession: sourceSession, atSeq: 2 },
    }, { fromSession: sourceSession, atSeq: 2 })
    const plans: any[] = []
    const { ctx } = fakeContext(undefined, {
      readRange: async (id) => id === childSession ? [{
        sessionId: childSession, seq: 1, ts: new Date().toISOString(), type: 'session.fork',
        data: { fromSession: sourceSession, atSeq: 2 },
      }] : [],
      onPlan: (options) => plans.push(options),
    })
    const create = createTaskMutationRoutes(ctx, store, 'project-a', new Map(), sessions)['/api/v1/tasks/create']!
    const next = await create.handle({ request: { method: 'POST', path: '/api/v1/tasks/create', body: {
      prompt: 'Rename that function', idempotencyKey: 'fork-follow-up', sessionId: childSession,
    } } }) as { task: { id: string; sessionId: string } }
    await until(async () => (await store.get('project-a', next.task.id))?.status === 'completed')
    expect(next.task.sessionId).toBe(childSession)
    expect(plans[0].context).toContain('Locate parseConfig in src/config.ts')
    expect(plans[0].context).toContain('parseConfig returns a validated configuration object')
    await store.appendTimelineEvent('project-a', { sessionId: childSession, seq: 2, ts: new Date().toISOString(), type: 'task.started' }, { taskId: next.task.id })
    await store.appendTimelineEvent('project-a', { sessionId: childSession, seq: 3, ts: new Date().toISOString(), type: 'task.completed' }, { taskId: next.task.id })
    const followUp = await create.handle({ request: { method: 'POST', path: '/api/v1/tasks/create', body: {
      prompt: 'Now update its call site', idempotencyKey: 'fork-follow-up-2', sessionId: childSession,
    } } }) as { task: { id: string; sessionId: string } }
    await until(async () => (await store.get('project-a', followUp.task.id))?.status === 'completed')
    expect(plans[1].context).toContain('Locate parseConfig in src/config.ts')
    expect(plans[1].context).toContain('Rename that function')
  })

  it('aborts a running orchestrator task when the versioned cancellation route is called', async () => {
    const path = join(temp(), 'state.sqlite')
    const store = new SQLiteTaskStore(path)
    const sessions = new SQLiteSessionIndexStore(path)
    const { ctx } = fakeContext((signal) => new Promise((_, reject) => {
      const abort = () => reject(new Error('aborted'))
      if (signal?.aborted) {
        abort()
        return
      }
      signal?.addEventListener('abort', abort, { once: true })
    }))
    const controllers = new Map<string, AbortController>()
    const routes = createTaskMutationRoutes(ctx, store, 'project-a', controllers, sessions)
    const create = await routes['/api/v1/tasks/create']!.handle({
      request: { method: 'POST', path: '/api/v1/tasks/create', body: { prompt: 'Wait until cancelled', idempotencyKey: 'request-cancel' } },
    }) as { task: { id: string } }
    await until(async () => (await store.get('project-a', create.task.id))?.status === 'running')
    const running = await store.get('project-a', create.task.id)
    expect(running?.version).toBe(2)
    const cancel = routes['/api/v1/tasks/cancel']!
    expect(cancel.validate({ id: create.task.id, expectedVersion: 2 })).toBe(true)
    const response = await cancel.handle({ request: { method: 'POST', path: '/api/v1/tasks/cancel', body: { id: create.task.id, expectedVersion: 2 } } }) as { task: { status: string } }
    expect(response.task.status).toBe('cancel_requested')
    await until(async () => (await store.get('project-a', create.task.id))?.status === 'cancelled')
  })

  it('rejects new task intake after shutdown starts and leaves no creation lease', async () => {
    const store = new SQLiteTaskStore(join(temp(), 'state.sqlite'))
    const { ctx } = fakeContext()
    const runtime = { accepting: false, activeCreations: 0, waiters: new Set<() => void>() }
    const routes = createTaskMutationRoutes(ctx, store, 'project-a', new Map(), new SQLiteSessionIndexStore(join(temp(), 'state.sqlite')), new Set(), runtime)
    await expect(routes['/api/v1/tasks/create']!.handle({
      request: { method: 'POST', path: '/api/v1/tasks/create', body: { prompt: 'Do not start', idempotencyKey: 'shutdown-request' } },
    })).rejects.toThrow(/shutting down/)
    expect(runtime.activeCreations).toBe(0)
    await expect(store.page('project-a')).resolves.toMatchObject({ items: [] })
  })

  it('reconciles from the stored byte checkpoint and refuses legacy unbounded scans', async () => {
    const store = new SQLiteSessionIndexStore(join(temp(), 'state.sqlite'))
    const first = { sessionId: 'session-a', seq: 1, ts: '2026-12-27T10:00:00.000Z', type: 'task.started', data: {} }
    const second = { sessionId: 'session-a', seq: 2, ts: '2026-12-27T10:00:01.000Z', type: 'future.event', data: { secret: 'not indexed' } }
    await store.append('project-a', first, {}, 100)
    let readArgs: unknown[] = []
    const ctx = { log: { readRange: async (...args: unknown[]) => { readArgs = args; return [second] } } } as unknown as Context
    await expect(reconcileSessionIndex(ctx, store, 'project-a', 'session-a', 1)).resolves.toBe(1)
    expect(readArgs).toEqual(['session-a', 2, 2, 100, 4 * 1024 * 1024])
    const expectedOffset = 100 + Buffer.byteLength(JSON.stringify(second), 'utf8') + 1
    await expect(store.getCheckpoint('project-a', 'session-a')).resolves.toEqual({ lastSeq: 2, nextByteOffset: expectedOffset })

    const legacy = new SQLiteSessionIndexStore(join(temp(), 'legacy.sqlite'))
    await legacy.append('project-a', { ...first, sessionId: 'legacy-session' }, {})
    await expect(reconcileSessionIndex(ctx, legacy, 'project-a', 'legacy-session', 1))
      .rejects.toThrow(/no byte offset/)
  })

  it('rejects malformed cancel versions before storage access', () => {
    const store = new SQLiteTaskStore(join(temp(), 'state.sqlite'))
    const { ctx } = fakeContext()
    const route = createTaskMutationRoutes(ctx, store, 'project-a', new Map(), new SQLiteSessionIndexStore(join(temp(), 'state.sqlite')))['/api/v1/tasks/cancel']!
    expect(route.validate({ id: 'a2e4b9f0-3a2c-4d5e-8f90-123456789abc', expectedVersion: '1' })).toBe(false)
    expect(route.validate({ id: 'not-a-uuid', expectedVersion: 1 })).toBe(false)
  })
})
