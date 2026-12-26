import type { Context } from 'cordis'
import { describe, expect, it, vi } from 'vitest'
import { READ_TOOL } from '../src/bundles/tools-local/index.js'
import type { SQLiteSessionIndexStore } from '../src/server/session-index-store.js'
import { createEvaluationReadRoutes } from '../src/server/evaluation-routes.js'

describe('evaluation readiness route', () => {
  it('checks owner labels and genuine session references without invoking scorers', async () => {
    const labels = {
      '5c7368ae-f9aa-4d22-b710-57b9c12104e5': 'good',
      '9ef15414-e529-4307-af78-08fd54b33cf3': 'good',
      'c582d494-18e3-4200-b060-6b24aa39caa0': 'good',
    }
    const call = vi.fn(async (name: string) => ({ ok: name === READ_TOOL, content: 'labels.json (5 lines):\n' + JSON.stringify(labels) }))
    const readRange = vi.fn(async (id: string) => id === 'c582d494-18e3-4200-b060-6b24aa39caa0' ? [] : [{ seq: 1 }])
    const ctx = {
      tools: { has: (name: string) => name === READ_TOOL, call },
      log: { create: () => 'eval-session', readRange, resume: async () => ({ sessionId: 'x', nextSeq: 21 }) },
    } as unknown as Context
    const sessions = { get: async () => undefined } as unknown as SQLiteSessionIndexStore
    const routes = createEvaluationReadRoutes(ctx, sessions, 'project-a')
    const result = await routes['/api/v1/evaluation/readiness']!({ request: { method: 'GET', path: '/api/v1/evaluation/readiness' } })
    expect(result).toMatchObject({
      status: 'blocked-human', totalLabels: 3, goodLabels: 3, badLabels: 0,
      genuineSessions: 2, scoringEnabled: false, labelsReturned: 3, labelsTruncated: false,
    })
    expect(call).toHaveBeenCalledWith(READ_TOOL, { path: 'labels.json' }, { sessionId: 'eval-session', actor: 'ui-evaluation-readiness' })
    expect(readRange).toHaveBeenCalledTimes(3)
  })

  it('bounds returned label details while computing readiness from the complete owner label file', async () => {
    const labels = Object.fromEntries(Array.from({ length: 101 }, (_, index) => [
      `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      index % 2 === 0 ? 'good' : 'bad',
    ]))
    const ctx = {
      tools: { has: (name: string) => name === READ_TOOL, call: async () => ({ ok: true, content: 'labels.json:\\n' + JSON.stringify(labels) }) },
      log: { create: () => 'eval-session', readRange: async () => [{ seq: 1 }], resume: async () => ({ sessionId: 'x', nextSeq: 2 }) },
    } as unknown as Context
    const routes = createEvaluationReadRoutes(ctx, { get: async () => undefined } as unknown as SQLiteSessionIndexStore, 'project-a')
    const result = await routes['/api/v1/evaluation/readiness']!({ request: { method: 'GET', path: '/api/v1/evaluation/readiness' } }) as {
      totalLabels: number; labelsReturned: number; labelsTruncated: boolean; labels: unknown[];
    }
    expect(result).toMatchObject({ totalLabels: 101, labelsReturned: 100, labelsTruncated: true })
    expect(result.labels).toHaveLength(100)
  })
})
