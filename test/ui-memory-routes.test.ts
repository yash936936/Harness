import { describe, expect, it, vi } from 'vitest'
import type { Context } from 'cordis'
import { createMemoryReadRoutes } from '../src/server/memory-routes.js'

function fixture(lastCompaction?: unknown, overrides: Record<string, unknown> = {}) {
  const page = vi.fn(async () => ({
    items: [{
      id: 'session-1:1',
      ts: '2026-12-26T10:00:00.000Z',
      sessionId: 'session-1',
      agentId: 'main',
      task: 'Inspect the project',
      approach: 'read_file',
      result: 'Review complete',
      outcome: 'done' as const,
      lesson: null,
      fromSeq: 1,
      toSeq: 8,
      steps: 2,
      toolCalls: 1,
      ...overrides,
    }],
    nextCursor: 'eyJ0cyI6IjIwMjYtMTItMjZUMTA6MDA6MDAuMDAwWiJ9',
  }))
  const ctx = {
    memory: {
      episodic: { page },
      lastCompaction,
    },
  } as unknown as Context
  return { routes: createMemoryReadRoutes(ctx), page }
}

describe('UI memory read routes', () => {
  it('uses a bounded keyset page and returns source provenance', async () => {
    const { routes, page } = fixture()
    const result = await routes['/api/v1/memory/episodes']!({
      request: {
        method: 'GET',
        path: '/api/v1/memory/episodes',
        query: { limit: '25', cursor: 'abc_123', order: 'desc', sessionId: 'session-1', outcome: 'done' },
      },
    }) as { items: Array<Record<string, unknown>>; nextCursor?: string }

    expect(page).toHaveBeenCalledWith(
      { order: 'desc', sessionId: 'session-1', outcome: 'done' },
      { limit: 25, cursor: 'abc_123' },
    )
    expect(result.items).toHaveLength(1)
    expect(result.items[0]).toMatchObject({
      id: 'session-1:1',
      sessionId: 'session-1',
      fromSeq: 1,
      toSeq: 8,
      outcome: 'done',
    })
    expect(result.nextCursor).toBeTruthy()
  })

  it('defaults to a 25-item page when no limit is supplied', async () => {
    const { routes, page } = fixture()
    await routes['/api/v1/memory/episodes']!({
      request: { method: 'GET', path: '/api/v1/memory/episodes' },
    })
    expect(page).toHaveBeenCalledWith({ order: 'desc' }, { limit: 25 })
  })

  it('rejects unknown query fields and out-of-range page limits', async () => {
    const { routes, page } = fixture()
    await expect(routes['/api/v1/memory/episodes']!({
      request: { method: 'GET', path: '/api/v1/memory/episodes', query: { actor: 'subagent:other' } },
    })).rejects.toMatchObject({ status: 400 })
    await expect(routes['/api/v1/memory/episodes']!({
      request: { method: 'GET', path: '/api/v1/memory/episodes', query: { limit: '41' } },
    })).rejects.toMatchObject({ status: 400 })
    expect(page).not.toHaveBeenCalled()
  })

  it('rejects malformed cursors, session IDs, and inverted date ranges', async () => {
    const { routes, page } = fixture()
    const invalidQueries: Array<Readonly<Record<string, string>>> = [
      { cursor: 'not a cursor' },
      { sessionId: '../outside' },
      { from: '2026-12-27T00:00:00Z', to: '2026-12-26T00:00:00Z' },
    ]
    for (const query of invalidQueries) {
      await expect(routes['/api/v1/memory/episodes']!({
        request: { method: 'GET', path: '/api/v1/memory/episodes', query },
      })).rejects.toMatchObject({ status: 400 })
    }
    expect(page).not.toHaveBeenCalled()
  })

  it('clips episode text by UTF-8 byte ceilings and removes control characters', async () => {
    const { routes } = fixture(undefined, {
      task: '😀'.repeat(300),
      approach: '😀'.repeat(200),
      result: '\u0001'.repeat(2_000),
      lesson: '😀'.repeat(300),
    })
    const result = await routes['/api/v1/memory/episodes']!({
      request: { method: 'GET', path: '/api/v1/memory/episodes', query: { limit: '1' } },
    }) as { items: Array<Record<string, unknown>> }
    const item = result.items[0]!
    expect(Buffer.byteLength(String(item.task), 'utf8')).toBeLessThanOrEqual(500)
    expect(Buffer.byteLength(String(item.approach), 'utf8')).toBeLessThanOrEqual(300)
    expect(Buffer.byteLength(String(item.result), 'utf8')).toBeLessThanOrEqual(1_000)
    expect(Buffer.byteLength(String(item.lesson), 'utf8')).toBeLessThanOrEqual(500)
    expect(String(item.result)).not.toContain('\u0001')
  })

  it('exposes only process-local compaction status metadata', async () => {
    const { routes } = fixture({
      ts: '2026-12-26T10:00:00.000Z',
      result: { examined: 12, promoted: [{ text: 'private lesson' }], failed: [], dryRun: false },
    })
    const result = routes['/api/v1/memory/compaction']!({
      request: { method: 'GET', path: '/api/v1/memory/compaction' },
    }) as { scope: string; lastRun: Record<string, unknown> }
    expect(result.scope).toContain('current-process')
    expect(result.lastRun).toMatchObject({ status: 'completed', examined: 12, promoted: 1, failed: 0 })
    expect(JSON.stringify(result)).not.toContain('private lesson')
  })
})
