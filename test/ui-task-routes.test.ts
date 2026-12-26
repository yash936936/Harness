import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from 'cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { SQLiteTaskStore } from '../src/server/task-store.js'
import { SQLiteSessionIndexStore } from '../src/server/session-index-store.js'
import { createTaskMutationRoutes, createTaskReadRoutes, summarizeTaskSessionEvent } from '../src/server/task-routes.js'

const dirs: string[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-task-routes-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function until(predicate: () => Promise<boolean>, timeoutMs = 2_000) {
  const started = Date.now()
  while (!(await predicate())) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for task state')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function fakeContext(plan: (signal?: AbortSignal) => Promise<unknown> = async () => ({ plan: { task: 'x', subtasks: [] }, attempts: 1 })) {
  let session = 0
  const logs: unknown[] = []
  const ctx = {
    log: {
      create: () => `session-${++session}`,
      append: async (...args: unknown[]) => { logs.push(args) },
    },
    llm: { has: (provider: string) => provider === 'mock' },
    egress: { redactValue: (value: unknown) => value },
    tools: { list: () => [{ name: 'write_file' }] },
    orchestrator: {
      plan: async (options: { signal?: AbortSignal }) => plan(options.signal),
      execute: async () => ({ status: 'completed', aborted: false, audit: { complete: true, missing: [] }, outputs: { step1: 'completed' }, subtasks: [] }),
    },
  }
  return { ctx: ctx as unknown as Context, logs }
}

describe('task API routes', () => {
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
    expect(response.task.prompt).toHaveLength(4_096)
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

  it('accepts task continuation only from an indexed session and keeps one task per session', async () => {
    const path = join(temp(), 'state.sqlite')
    const store = new SQLiteTaskStore(path)
    const sessions = new SQLiteSessionIndexStore(path)
    await sessions.append('project-a', {
      sessionId: '11111111-1111-4111-8111-111111111111', seq: 1, ts: new Date().toISOString(), type: 'session.fork', data: {},
    }, { fromSession: 'session-source', atSeq: 3 })
    const { ctx } = fakeContext()
    const routes = createTaskMutationRoutes(ctx, store, 'project-a', new Map(), sessions)
    const create = routes['/api/v1/tasks/create']!
    const body = { prompt: 'Continue the work', idempotencyKey: 'continue-1', sessionId: '11111111-1111-4111-8111-111111111111' }
    expect(create.validate(body)).toBe(true)
    const response = await create.handle({ request: { method: 'POST', path: '/api/v1/tasks/create', body } }) as { task: { id: string; sessionId: string } }
    expect(response.task.sessionId).toBe('11111111-1111-4111-8111-111111111111')
    await until(async () => (await store.get('project-a', response.task.id))?.status === 'completed')
    await expect(create.handle({ request: { method: 'POST', path: '/api/v1/tasks/create', body: { ...body, idempotencyKey: 'continue-2' } } }))
      .rejects.toThrow(/already assigned/)
  })

  it('aborts a running orchestrator task when the versioned cancellation route is called', async () => {
    const path = join(temp(), 'state.sqlite')
    const store = new SQLiteTaskStore(path)
    const sessions = new SQLiteSessionIndexStore(path)
    const { ctx } = fakeContext((signal) => new Promise((_, reject) => {
      signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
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

  it('rejects malformed cancel versions before storage access', () => {
    const store = new SQLiteTaskStore(join(temp(), 'state.sqlite'))
    const { ctx } = fakeContext()
    const route = createTaskMutationRoutes(ctx, store, 'project-a', new Map(), new SQLiteSessionIndexStore(join(temp(), 'state.sqlite')))['/api/v1/tasks/cancel']!
    expect(route.validate({ id: 'a2e4b9f0-3a2c-4d5e-8f90-123456789abc', expectedVersion: '1' })).toBe(false)
    expect(route.validate({ id: 'not-a-uuid', expectedVersion: 1 })).toBe(false)
  })
})
