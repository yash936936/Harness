import type { Context } from 'cordis'
import { describe, expect, it, vi } from 'vitest'
import { LIST_TOOL, SEARCH_TOOL } from '../src/bundles/retrieval-tools/index.js'
import { createProjectReadRoutes } from '../src/server/project-routes.js'

describe('project retrieval routes', () => {
  it('returns current project metadata and uses only bounded registered read-only retrieval tools', async () => {
    const call = vi.fn(async (name: string, _input: unknown, _options: unknown) => ({
      ok: true,
      content: name === LIST_TOOL ? '2 files:\nsrc/index.ts\nREADME.md' : '<<<CODE nonce #1 src/index.ts:1-2>>>\n1| export {}\n<<<END nonce>>>',
    }))
    const ctx = {
      tools: {
        has: (name: string) => name === LIST_TOOL || name === SEARCH_TOOL,
        call,
      },
      log: { create: () => 'project-session' },
    } as unknown as Context
    const routes = createProjectReadRoutes(ctx, '/work/Harness', 'project-a')
    await expect(routes['/api/v1/projects/current']!({ request: { method: 'GET', path: '/api/v1/projects/current' } }))
      .resolves.toMatchObject({ projectId: 'project-a', name: 'Harness', profile: 'coding', retrieval: true })
    await expect(routes['/api/v1/projects/files']!({ request: { method: 'GET', path: '/api/v1/projects/files', query: { path: 'src' } } }))
      .resolves.toMatchObject({ path: 'src', bounded: true, content: expect.stringContaining('src/index.ts'), truncated: false })
    await expect(routes['/api/v1/projects/search']!({ request: { method: 'GET', path: '/api/v1/projects/search', query: { query: 'export', path: 'src', k: '8' } } }))
      .resolves.toMatchObject({ query: 'export', path: 'src', k: 8, bounded: true })
    expect(call).toHaveBeenNthCalledWith(1, LIST_TOOL, { path: 'src' }, { sessionId: 'project-session', actor: 'ui-project-browser' })
    expect(call).toHaveBeenNthCalledWith(2, SEARCH_TOOL, { query: 'export', path: 'src', k: 8 }, { sessionId: 'project-session', actor: 'ui-project-browser' })
  })

  it('clips large project retrieval output at the transport ceiling and marks it explicitly', async () => {
    const ctx = {
      tools: { has: (name: string) => name === LIST_TOOL, call: async () => ({ ok: true, content: 'x'.repeat(5_000) }) },
      log: { create: () => 'project-session' },
    } as unknown as Context
    const routes = createProjectReadRoutes(ctx, '/work/Harness', 'project-a')
    const result = await routes['/api/v1/projects/files']!({ request: { method: 'GET', path: '/api/v1/projects/files' } }) as {
      content: string; truncated: boolean; bounded: boolean;
    }
    expect(result).toMatchObject({ truncated: true, bounded: true })
    expect(result.content).toHaveLength(4_096)
  })

  it('rejects unsupported query fields and unavailable retrieval tools', async () => {
    const ctx = {
      tools: { has: () => false, call: vi.fn() },
      log: { create: () => 'project-session' },
    } as unknown as Context
    const routes = createProjectReadRoutes(ctx, '/work/Harness', 'project-a')
    await expect(routes['/api/v1/projects/files']!({ request: { method: 'GET', path: '/api/v1/projects/files', query: { path: '../outside' } } }))
      .rejects.toThrow(/listing is unavailable|outside/)
    await expect(routes['/api/v1/projects/search']!({ request: { method: 'GET', path: '/api/v1/projects/search', query: { query: 'x', extra: '1' } } }))
      .rejects.toThrow(/requires a query/)
  })
})
