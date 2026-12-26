import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Context } from 'cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { SQLiteSessionIndexStore } from '../src/server/session-index-store.js'
import { createSessionMutationRoutes, createSessionReadRoutes } from '../src/server/session-routes.js'

const dirs: string[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-session-routes-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('session API routes', () => {
  it('serves indexed session details and bounded event pages', async () => {
    const store = new SQLiteSessionIndexStore(join(temp(), 'state.sqlite'))
    await store.append('project-a', { sessionId: 'session-a', seq: 1, ts: '2026-12-27T10:00:00.000Z', type: 'task.started', data: {}, actor: 'ui-task' }, { taskId: 'task-a' }, 100)
    await store.append('project-a', { sessionId: 'session-a', seq: 2, ts: '2026-12-27T10:00:01.000Z', type: 'tool.call', data: {}, actor: 'agent' }, { name: 'write_file' }, 200)
    const readCtx = { log: { resume: async (sessionId: string) => ({ sessionId, nextSeq: 3 }), peekLastSeq: async () => 2, readRange: async () => [] } } as unknown as Context
    const routes = createSessionReadRoutes(readCtx, store, 'project-a')
    await expect(routes['/api/v1/sessions']!({ request: { method: 'GET', path: '/api/v1/sessions', query: { limit: '10' } } }))
      .resolves.toMatchObject({ items: [{ sessionId: 'session-a', eventCount: 2 }] })
    await expect(routes['/api/v1/sessions/detail']!({ request: { method: 'GET', path: '/api/v1/sessions/detail', query: { sessionId: 'session-a' } } }))
      .resolves.toMatchObject({ session: { sessionId: 'session-a', lastSeq: 2 } })
    await expect(routes['/api/v1/sessions/events']!({ request: { method: 'GET', path: '/api/v1/sessions/events', query: { sessionId: 'session-a', limit: '1' } } }))
      .resolves.toMatchObject({ items: [{ seq: 1, type: 'task.started' }], nextAfterSeq: 1 })
  })

  it('uses the indexed checkpoint and reports the current catch-up boundary', async () => {
    const store = new SQLiteSessionIndexStore(join(temp(), 'state.sqlite'))
    await store.append('project-a', { sessionId: 'large-session', seq: 6_001, ts: '2026-12-27T10:00:00.000Z', type: 'tool.call', data: {} }, {}, 12_345)
    const ctx = { log: { resume: async (sessionId: string) => ({ sessionId, nextSeq: 6_002 }), peekLastSeq: async () => 6_001, readRange: async () => [] } } as unknown as Context
    const routes = createSessionReadRoutes(ctx, store, 'project-a')
    await expect(routes['/api/v1/sessions/detail']!({ request: { method: 'GET', path: '/api/v1/sessions/detail', query: { sessionId: 'large-session' } } }))
      .resolves.toMatchObject({ session: { sessionId: 'large-session', lastSeq: 6_001, eventCount: 1, sourceComplete: true } })
  })

  it('keeps sourceComplete false when a byte-limited batch indexes fewer than the source tail', async () => {
    const store = new SQLiteSessionIndexStore(join(temp(), 'state.sqlite'))
    await store.append('project-a', { sessionId: 'large-session', seq: 1, ts: '2026-12-27T10:00:00.000Z', type: 'task.started', data: {} }, {}, 100)
    await store.append('project-a', { sessionId: 'large-session', seq: 2, ts: '2026-12-27T10:00:01.000Z', type: 'tool.call', data: {} }, {}, 200)
    const ctx = { log: { resume: async (sessionId: string) => ({ sessionId, nextSeq: 5 }), peekLastSeq: async () => 4, readRange: async () => [] } } as unknown as Context
    const routes = createSessionReadRoutes(ctx, store, 'project-a')
    await expect(routes['/api/v1/sessions/detail']!({ request: { method: 'GET', path: '/api/v1/sessions/detail', query: { sessionId: 'large-session' } } }))
      .resolves.toMatchObject({ session: { lastSeq: 2, sourceComplete: false } })
  })

  it('refuses a default fork while the indexed source is behind the source log tail', async () => {
    const store = new SQLiteSessionIndexStore(join(temp(), 'state.sqlite'))
    await store.append('project-a', { sessionId: 'large-session', seq: 1, ts: '2026-12-27T10:00:00.000Z', type: 'task.started', data: {} }, {}, 100)
    const ctx = { log: { resume: async (sessionId: string) => ({ sessionId, nextSeq: 4 }), peekLastSeq: async () => 3, readRange: async () => [], fork: async () => { throw new Error('fork must not run') } } } as unknown as Context
    const routes = createSessionMutationRoutes(ctx, store, 'project-a')
    await expect(routes['/api/v1/sessions/fork']!.handle({ request: { method: 'POST', path: '/api/v1/sessions/fork', body: { sessionId: 'large-session' } } }))
      .rejects.toThrow(/still catching up/)
  })

  it('does not mark an indexed session complete when its source file tail is behind', async () => {
    const store = new SQLiteSessionIndexStore(join(temp(), 'state.sqlite'))
    await store.append('project-a', { sessionId: 'truncated-session', seq: 1, ts: '2026-12-27T10:00:00.000Z', type: 'task.started', data: {} }, {}, 100)
    await store.append('project-a', { sessionId: 'truncated-session', seq: 2, ts: '2026-12-27T10:00:01.000Z', type: 'tool.call', data: {} }, {}, 200)
    const ctx = { log: { peekLastSeq: async () => 1, readRange: async () => [] } } as unknown as Context
    const routes = createSessionReadRoutes(ctx, store, 'project-a')
    await expect(routes['/api/v1/sessions/detail']!({ request: { method: 'GET', path: '/api/v1/sessions/detail', query: { sessionId: 'truncated-session' } } }))
      .resolves.toMatchObject({ session: { lastSeq: 2, sourceComplete: false } })
  })

  it('creates a new indexed branch from a validated source sequence', async () => {
    const store = new SQLiteSessionIndexStore(join(temp(), 'state.sqlite'))
    await store.append('project-a', { sessionId: 'session-a', seq: 1, ts: '2026-12-27T10:00:00.000Z', type: 'task.started', data: {} }, {}, 100)
    const ctx = {
      log: {
        resume: async (sessionId: string) => ({ sessionId, nextSeq: 2 }),
        peekLastSeq: async () => 1,
        readRange: async () => [],
        fork: async (sourceId: string, atSeq?: number) => {
          const newId = 'fork-session'
          await store.append('project-a', { sessionId: newId, seq: 1, ts: '2026-12-27T10:01:00.000Z', type: 'session.fork', data: { fromSession: sourceId, atSeq } }, { fromSession: sourceId, atSeq: atSeq ?? 1 }, 200)
          return newId
        },
      },
    } as unknown as Context
    const routes = createSessionMutationRoutes(ctx, store, 'project-a')
    const route = routes['/api/v1/sessions/fork']!
    expect(route.validate({ sessionId: 'session-a', atSeq: 1 })).toBe(true)
    expect(route.validate({ sessionId: 'session-a', atSeq: '1' })).toBe(false)
    await expect(route.handle({ request: { method: 'POST', path: '/api/v1/sessions/fork', body: { sessionId: 'session-a', atSeq: 1 } } }))
      .resolves.toMatchObject({ sessionId: 'fork-session', forkedFrom: 'session-a', atSeq: 1, session: { sessionId: 'fork-session' } })
  })
})
