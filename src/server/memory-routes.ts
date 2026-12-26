import type { Context } from 'cordis'
import type { EpisodeOutcome } from '../bundles/memory/index.js'
import { LocalApiRouteError, type LocalApiHandler } from './local-api.js'

const EPISODE_QUERY_KEYS = new Set(['limit', 'cursor', 'order', 'sessionId', 'agentId', 'task', 'outcome', 'from', 'to'])

function invalid(message: string): never {
  throw new LocalApiRouteError(400, 'invalid_request', message)
}

function boundedText(value: string | undefined, name: string, max: number): string | undefined {
  if (value === undefined) return undefined
  if (!value.trim() || value.length > max || value.includes('\0')) invalid(`memory episodes: ${name} is invalid`)
  return value
}

function clipUtf8(value: string, maxBytes: number): string {
  let result = ''
  let bytes = 0
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    const safeChar = code < 0x20 || code === 0x7f ? ' ' : char
    const size = Buffer.byteLength(safeChar, 'utf8')
    if (bytes + size > maxBytes) break
    result += safeChar
    bytes += size
  }
  return result
}

function parseLimit(value: string | undefined): number {
  if (value === undefined) return 25
  if (!/^(?:[1-9][0-9]{0,2})$/.test(value)) invalid('memory episodes: limit must be an integer from 1 to 40')
  const limit = Number(value)
  if (limit > 40) invalid('memory episodes: limit must be an integer from 1 to 40')
  return limit
}

function parseDate(value: string | undefined, name: string): string | undefined {
  if (value === undefined) return undefined
  if (value.length > 32 || !Number.isFinite(Date.parse(value))) invalid(`memory episodes: ${name} must be a valid date`)
  return value
}

/** Read-only, bounded views for the local single-user owner surface. */
export function createMemoryReadRoutes(ctx: Context): Readonly<Record<string, LocalApiHandler>> {
  return {
    '/api/v1/memory/episodes': async ({ request }) => {
      const query = request.query ?? {}
      for (const key of Object.keys(query)) if (!EPISODE_QUERY_KEYS.has(key)) invalid(`memory episodes: unsupported query parameter "${key}"`)

      const limit = parseLimit(query.limit)
      const cursor = boundedText(query.cursor, 'cursor', 1_024)
      if (cursor && !/^[A-Za-z0-9_-]+$/.test(cursor)) invalid('memory episodes: cursor is malformed')
      const order = query.order ?? 'desc'
      if (order !== 'asc' && order !== 'desc') invalid('memory episodes: order must be asc or desc')
      const sessionId = boundedText(query.sessionId, 'sessionId', 128)
      if (sessionId && (!/^[A-Za-z0-9._-]+$/.test(sessionId) || sessionId === '.' || sessionId === '..')) invalid('memory episodes: sessionId is invalid')
      const agentId = boundedText(query.agentId, 'agentId', 128)
      if (agentId && !/^[A-Za-z0-9:_-]+$/.test(agentId)) invalid('memory episodes: agentId is invalid')
      const task = boundedText(query.task, 'task', 200)
      const outcome = query.outcome
      if (outcome !== undefined && outcome !== 'done' && outcome !== 'max_steps' && outcome !== 'error') invalid('memory episodes: outcome is invalid')
      const from = parseDate(query.from, 'from')
      const to = parseDate(query.to, 'to')
      if (from && to && Date.parse(from) >= Date.parse(to)) invalid('memory episodes: from must be earlier than to')

      const page = await ctx.memory.episodic.page({
        order,
        ...(sessionId ? { sessionId } : {}),
        ...(agentId ? { agentId } : {}),
        ...(task ? { task } : {}),
        ...(outcome ? { outcome: outcome as EpisodeOutcome } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      }, { limit, ...(cursor ? { cursor } : {}) })

      return {
        items: page.items.map((episode) => ({
          id: episode.id,
          ts: episode.ts,
          sessionId: episode.sessionId,
          agentId: episode.agentId,
          task: clipUtf8(episode.task, 500),
          approach: clipUtf8(episode.approach, 300),
          result: clipUtf8(episode.result, 1_000),
          outcome: episode.outcome,
          lesson: episode.lesson ? clipUtf8(episode.lesson, 500) : null,
          fromSeq: episode.fromSeq,
          toSeq: episode.toSeq,
          steps: episode.steps,
          toolCalls: episode.toolCalls,
        })),
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      }
    },
    '/api/v1/memory/compaction': () => {
      const last = ctx.memory.lastCompaction
      if (!last) return { available: true, lastRun: null, scope: 'current-process automatic compaction only' }
      return {
        available: true,
        scope: 'current-process automatic compaction only',
        lastRun: {
          ts: last.ts,
          status: last.error ? 'failed' : 'completed',
          ...(last.error ? { error: last.error.slice(0, 500) } : {}),
          ...(last.result ? {
            examined: last.result.examined,
            promoted: last.result.promoted.length,
            failed: last.result.failed.length,
            dryRun: last.result.dryRun,
          } : {}),
        },
      }
    },
  }
}
