import { createHash } from 'node:crypto'
import type { Context } from 'cordis'
import { READ_TOOL } from '../bundles/tools-local/index.js'
import type { SQLiteSessionIndexStore } from './session-index-store.js'
import { LocalApiRouteError, type LocalApiHandler } from './local-api.js'

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function createEvaluationReadRoutes(ctx: Context, sessions: SQLiteSessionIndexStore, projectId: string): Readonly<Record<string, LocalApiHandler>> {
  return {
    '/api/v1/evaluation/readiness': async ({ request }) => {
      if (Object.keys(request.query ?? {}).length) throw new LocalApiRouteError(400, 'invalid_request', 'evaluation readiness does not accept query parameters')
      if (!ctx.tools.has(READ_TOOL)) throw new LocalApiRouteError(503, 'internal_error', 'owner label file cannot be read in the active profile')
      const result = await ctx.tools.call(READ_TOOL, { path: 'labels.json' }, { sessionId: ctx.log.create(), actor: 'ui-evaluation-readiness' })
      if (!result.ok) throw new LocalApiRouteError(503, 'internal_error', 'owner label file is unavailable')
      const text = String(result.content)
      const newline = text.indexOf('\n')
      if (newline < 0) throw new LocalApiRouteError(500, 'internal_error', 'owner label file response is malformed')
      const source = text.slice(newline + 1)
      let parsed: unknown
      try { parsed = JSON.parse(source) } catch { throw new LocalApiRouteError(500, 'internal_error', 'owner label file is not valid JSON') }
      if (!isRecord(parsed) || Object.keys(parsed).length > 1_000 ||
          Object.entries(parsed).some(([id, label]) => !/^[0-9a-f-]{36}$/i.test(id) || (label !== 'good' && label !== 'bad'))) {
        throw new LocalApiRouteError(500, 'internal_error', 'owner label file does not match the expected session label schema')
      }
      const labels = await Promise.all(Object.entries(parsed).map(async ([sessionId, label]) => {
        const first = await ctx.log.readRange(sessionId, 1, 1).catch(() => [])
        const indexed = await sessions.get(projectId, sessionId).catch(() => undefined)
        const cursor = first.length ? await ctx.log.resume(sessionId).catch(() => undefined) : undefined
        return {
          sessionId,
          label,
          genuineSessionPresent: first.length > 0,
          eventCount: cursor ? Math.max(0, cursor.nextSeq - 1) : 0,
          indexed: !!indexed,
        }
      }))
      const good = labels.filter((item) => item.label === 'good').length
      const bad = labels.filter((item) => item.label === 'bad').length
      const genuine = labels.filter((item) => item.genuineSessionPresent).length
      const minimumMet = labels.length >= 10 && good > 0 && bad > 0 && genuine === labels.length
      return {
        status: minimumMet ? 'awaiting-owner-provenance-commit' : 'blocked-human',
        totalLabels: labels.length,
        goodLabels: good,
        badLabels: bad,
        genuineSessions: genuine,
        minimumLabels: 10,
        hasBothClasses: good > 0 && bad > 0,
        allSessionsPresent: genuine === labels.length,
        labelsSha256: createHash('sha256').update(source, 'utf8').digest('hex'),
        scoringEnabled: false,
        reason: minimumMet
          ? 'Label count and genuine-session checks pass, but the owner must complete and verify the required provenance commit before scoring.'
          : 'Human evaluation requires at least 10 genuine sessions and both good and bad owner labels. Scoring remains disabled.',
        labelsReturned: Math.min(labels.length, 100),
        labelsTruncated: labels.length > 100,
        labels: labels.slice(0, 100),
      }
    },
  }
}
