import type { Context } from 'cordis'
import { LocalApiRouteError, type LocalApiHandler, type LocalApiMutationRoute } from './local-api.js'

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function queryValues(query: Readonly<Record<string, string>> | undefined): { limit: number; cursor?: string } {
  const value = query ?? {}
  if (Object.keys(value).some((key) => key !== 'limit' && key !== 'cursor')) {
    throw new LocalApiRouteError(400, 'invalid_request', 'approval query contains an unsupported field')
  }
  const limit = value.limit === undefined ? 25 : Number(value.limit)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw new LocalApiRouteError(400, 'invalid_request', 'approval page limit must be from 1 to 50')
  }
  if (value.cursor !== undefined && (value.cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value.cursor))) {
    throw new LocalApiRouteError(400, 'invalid_request', 'approval cursor is invalid')
  }
  return { limit, ...(value.cursor ? { cursor: value.cursor } : {}) }
}

function historyQuery(query: Readonly<Record<string, string>> | undefined): { limit: number; cursor?: string; status?: 'approved' | 'denied' | 'expired' } {
  const value = query ?? {}
  if (Object.keys(value).some((key) => !['limit', 'cursor', 'status'].includes(key))) {
    throw new LocalApiRouteError(400, 'invalid_request', 'approval history query contains an unsupported field')
  }
  const base = queryValues({ ...(value.limit !== undefined ? { limit: value.limit } : {}), ...(value.cursor !== undefined ? { cursor: value.cursor } : {}) })
  if (value.status !== undefined && !['approved', 'denied', 'expired'].includes(value.status)) {
    throw new LocalApiRouteError(400, 'invalid_request', 'approval history status is invalid')
  }
  return { ...base, ...(value.status ? { status: value.status as 'approved' | 'denied' | 'expired' } : {}) }
}

export function createApprovalReadRoutes(ctx: Context): Readonly<Record<string, LocalApiHandler>> {
  return {
    '/api/v1/approvals/history': async ({ request }) => {
      const page = await ctx.policy.approvalHistory(historyQuery(request.query))
      return {
        items: page.items.map((record) => ({
          id: record.request.id,
          sessionId: record.request.sessionId,
          tool: record.request.tool,
          actionClass: record.request.class,
          reason: record.request.reason,
          requestedAt: record.request.requestedAt,
          status: record.status,
          expiresAt: record.expiresAt,
          decision: record.decision,
          version: record.version,
        })),
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      }
    },
    '/api/v1/approvals': async ({ request }) => {
      const page = await ctx.policy.approvalPage(queryValues(request.query))
      return {
        items: page.items.map((record) => ({
          id: record.request.id,
          sessionId: record.request.sessionId,
          ...(record.request.actor ? { actor: record.request.actor } : {}),
          tool: record.request.tool,
          actionClass: record.request.class,
          reason: record.request.reason,
          input: record.request.input,
          ...(record.request.score !== undefined ? { score: record.request.score } : {}),
          requestedAt: record.request.requestedAt,
          status: record.status,
          expiresAt: record.expiresAt,
          version: record.version,
        })),
        pendingCount: page.pendingCount,
        ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
      }
    },
  }
}

export function createApprovalMutationRoutes(ctx: Context): Readonly<Record<string, LocalApiMutationRoute>> {
  return {
    '/api/v1/approvals/resolve': {
      validate(body) {
        return isRecord(body) &&
          Object.keys(body).every((key) => ['id', 'expectedVersion', 'approve', 'note'].includes(key)) &&
          typeof body.id === 'string' && /^ap-[0-9a-f-]{36}$/i.test(body.id) &&
          typeof body.expectedVersion === 'number' && Number.isSafeInteger(body.expectedVersion) && body.expectedVersion > 0 &&
          typeof body.approve === 'boolean' &&
          (body.note === undefined || (typeof body.note === 'string' && body.note.length <= 2_000))
      },
      async handle({ request }) {
        const body = request.body as { id: string; expectedVersion: number; approve: boolean; note?: string }
        try {
          await ctx.policy.resolvePersisted(body.id, body.expectedVersion, {
            approve: body.approve,
            by: 'local-user',
            ...(body.note ? { note: body.note } : {}),
          })
        } catch (error) {
          const message = error instanceof Error ? error.message : 'approval could not be resolved'
          if (/stale|expired|no active pending|no pending approval|no longer pending/i.test(message)) {
            throw new LocalApiRouteError(409, 'conflict', 'approval is no longer pending or its version is stale')
          }
          throw error
        }
        return { resolved: true, id: body.id, approve: body.approve }
      },
    },
  }
}
