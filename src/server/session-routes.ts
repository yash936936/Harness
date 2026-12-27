import type { Context } from 'cordis'
import { LocalApiRouteError, type LocalApiHandler, type LocalApiMutationRoute } from './local-api.js'
import type { SQLiteSessionIndexStore } from './session-index-store.js'
import { reconcileSessionIndex } from './task-routes.js'

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
function sessionId(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(value) || value === '.' || value === '..') {
    throw new LocalApiRouteError(400, 'invalid_request', 'sessionId is invalid')
  }
  return value
}
function pageQuery(query: Readonly<Record<string, string>> | undefined): { limit: number; cursor?: string } {
  const value = query ?? {}
  if (Object.keys(value).some((key) => key !== 'limit' && key !== 'cursor')) throw new LocalApiRouteError(400, 'invalid_request', 'session query contains an unsupported field')
  const limit = value.limit === undefined ? 25 : Number(value.limit)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new LocalApiRouteError(400, 'invalid_request', 'session page limit must be from 1 to 50')
  if (value.cursor !== undefined && (value.cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value.cursor))) throw new LocalApiRouteError(400, 'invalid_request', 'session cursor is invalid')
  return { limit, ...(value.cursor ? { cursor: value.cursor } : {}) }
}
function eventQuery(query: Readonly<Record<string, string>> | undefined): { sessionId: string; limit: number; afterSeq: number } {
  const value = query ?? {}
  if (Object.keys(value).some((key) => !['sessionId', 'limit', 'afterSeq'].includes(key))) throw new LocalApiRouteError(400, 'invalid_request', 'session event query contains an unsupported field')
  const id = sessionId(value.sessionId)
  const limit = value.limit === undefined ? 25 : Number(value.limit)
  const afterSeq = value.afterSeq === undefined ? 0 : Number(value.afterSeq)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 || !Number.isSafeInteger(afterSeq) || afterSeq < 0) throw new LocalApiRouteError(400, 'invalid_request', 'session event limit or afterSeq is invalid')
  return { sessionId: id, limit, afterSeq }
}

export function createSessionReadRoutes(ctx: Context, store: SQLiteSessionIndexStore, projectId: string): Readonly<Record<string, LocalApiHandler>> {
  return {
    '/api/v1/sessions': async ({ request }) => store.page(projectId, pageQuery(request.query)),
    '/api/v1/sessions/detail': async ({ request }) => {
      const query = request.query ?? {}
      if (Object.keys(query).length !== 1) throw new LocalApiRouteError(400, 'invalid_request', 'session detail requires only sessionId')
      const id = sessionId(query.sessionId)
      await reconcileSessionIndex(ctx, store, projectId, id)
      const session = await store.get(projectId, id)
      if (!session) throw new LocalApiRouteError(404, 'not_found', 'session was not found')
      const sourceLastSeq = await ctx.log.peekLastSeq(id)
      return { session: { ...session, sourceComplete: session.lastSeq === sourceLastSeq } }
    },
    '/api/v1/sessions/events': async ({ request }) => {
      const query = eventQuery(request.query)
      await reconcileSessionIndex(ctx, store, projectId, query.sessionId)
      const session = await store.get(projectId, query.sessionId)
      if (!session) throw new LocalApiRouteError(404, 'not_found', 'session was not found')
      return store.pageEvents(projectId, query.sessionId, { limit: query.limit, afterSeq: query.afterSeq })
    },
  }
}

export function createSessionMutationRoutes(ctx: Context, store: SQLiteSessionIndexStore, projectId: string): Readonly<Record<string, LocalApiMutationRoute>> {
  const fork = async (sourceId: string, atSeq?: number) => {
    const source = await store.get(projectId, sourceId)
    if (!source) throw new LocalApiRouteError(404, 'not_found', 'source session was not found')
    await reconcileSessionIndex(ctx, store, projectId, sourceId)
    const checkpoint = await store.getCheckpoint(projectId, sourceId)
    if (!checkpoint) throw new LocalApiRouteError(409, 'conflict', 'source session index is not ready for a bounded fork')
    const sourceLastSeq = await ctx.log.peekLastSeq(sourceId)
    if (atSeq === undefined && checkpoint.lastSeq !== sourceLastSeq) throw new LocalApiRouteError(409, 'conflict', 'source session index is still catching up; retry after the next indexed page')
    const cut = atSeq ?? checkpoint.lastSeq
    if (cut > checkpoint.lastSeq || cut > sourceLastSeq) throw new LocalApiRouteError(409, 'conflict', 'requested fork sequence is not present in the indexed source history')
    try {
      const newSessionId = await ctx.log.fork(sourceId, cut)
      await reconcileSessionIndex(ctx, store, projectId, newSessionId)
      const session = await store.get(projectId, newSessionId)
      if (!session) throw new Error('forked session was not indexed')
      return { sessionId: newSessionId, forkedFrom: sourceId, atSeq: cut, session }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'session fork failed'
      if (/fork limit/.test(message)) throw new LocalApiRouteError(413, 'payload_too_large', 'session is too large to fork; choose an earlier sequence')
      if (/no seq|unknown or empty|incomplete event range|already exists/.test(message)) throw new LocalApiRouteError(409, 'conflict', 'session fork range is no longer valid')
      throw error
    }
  }
  return {
    '/api/v1/sessions/resume': {
      validate(body) { return isRecord(body) && Object.keys(body).length === 1 && typeof body.sessionId === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(body.sessionId) },
      async handle({ request }) {
        const body = request.body as { sessionId: string }
        return fork(sessionId(body.sessionId))
      },
    },
    '/api/v1/sessions/fork': {
      validate(body) {
        return isRecord(body) && Object.keys(body).every((key) => ['sessionId', 'atSeq'].includes(key)) &&
          typeof body.sessionId === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(body.sessionId) &&
          (body.atSeq === undefined || (typeof body.atSeq === 'number' && Number.isSafeInteger(body.atSeq) && body.atSeq > 0))
      },
      async handle({ request }) {
        const body = request.body as { sessionId: string; atSeq?: number }
        return fork(sessionId(body.sessionId), body.atSeq)
      },
    },
  }
}
