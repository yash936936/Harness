import type { Context } from 'cordis'
import { createHash } from 'node:crypto'
import { LocalApiRouteError, type LocalApiHandler, type LocalApiMutationRoute } from './local-api.js'

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function queryValues(query: Readonly<Record<string, string>> | undefined, defaultLimit = 25, maxLimit = 50): { limit: number; cursor?: string } {
  const value = query ?? {}
  if (Object.keys(value).some((key) => key !== 'limit' && key !== 'cursor')) {
    throw new LocalApiRouteError(400, 'invalid_request', 'approval query contains an unsupported field')
  }
  const limit = value.limit === undefined ? defaultLimit : Number(value.limit)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxLimit) {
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

function snapshotQuery(query: Readonly<Record<string, string>> | undefined): { id: string; offset: number; limit: number } {
  const value = query ?? {}
  if (Object.keys(value).some((key) => !['id', 'offset', 'limit'].includes(key)) ||
      typeof value.id !== 'string' || !/^ap-[0-9a-f-]{36}$/i.test(value.id)) {
    throw new LocalApiRouteError(400, 'invalid_request', 'approval snapshot query is invalid')
  }
  const offset = value.offset === undefined ? 0 : Number(value.offset)
  const limit = value.limit === undefined ? 4_096 : Number(value.limit)
  if ((value.offset !== undefined && !/^\\d+$/.test(value.offset)) ||
      (value.limit !== undefined && !/^\\d+$/.test(value.limit)) ||
      !Number.isSafeInteger(offset) || offset < 0 || offset > 8 * 1024 * 1024 ||
      !Number.isSafeInteger(limit) || limit < 128 || limit > 8_192) {
    throw new LocalApiRouteError(400, 'invalid_request', 'approval snapshot offset or page size is invalid')
  }
  return { id: value.id, offset, limit }
}

export function createApprovalReadRoutes(ctx: Context): Readonly<Record<string, LocalApiHandler>> {
  return {
    '/api/v1/approvals/snapshot': async ({ request }) => {
      const query = snapshotQuery(request.query)
      try {
        return await ctx.policy.approvalSnapshotPage(query.id, query.offset, query.limit)
      } catch (error) {
        const message = error instanceof Error ? error.message : 'approval snapshot is unavailable'
        if (/no active pending approval|no longer pending|snapshots are unavailable/i.test(message)) {
          throw new LocalApiRouteError(409, 'conflict', 'approval is no longer pending or its snapshot is unavailable')
        }
        throw error
      }
    },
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
      const page = await ctx.policy.approvalPage(queryValues(request.query, 1, 1))
      return {
        items: page.items.map((record) => ({
          id: record.request.id,
          sessionId: record.request.sessionId,
          ...(record.request.actor ? { actor: record.request.actor } : {}),
          tool: record.request.tool,
          actionClass: record.request.class,
          reason: record.request.reason,
          inputBytes: Buffer.byteLength(JSON.stringify(record.request.input, null, 2) ?? 'null', 'utf8'),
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


const APPROVAL_CONTENT_PAGE_BYTES = 64 * 1024
const APPROVAL_CONTENT_CHUNK_CHARS = 3_000
const APPROVAL_CONTENT_MAX_BYTES = 2 * 1024 * 1024

function approvalContentQuery(query: Readonly<Record<string, string>> | undefined): { id: string; offsetBytes: number; limitBytes: number } {
  const value = query ?? {}
  if (Object.keys(value).some((key) => !['id', 'offsetBytes', 'limitBytes'].includes(key)) ||
      typeof value.id !== 'string' || !/^ap-[0-9a-f-]{36}$/i.test(value.id)) {
    throw new LocalApiRouteError(400, 'invalid_request', 'approval content query is invalid')
  }
  const offsetBytes = value.offsetBytes === undefined ? 0 : Number(value.offsetBytes)
  const limitBytes = value.limitBytes === undefined ? APPROVAL_CONTENT_PAGE_BYTES : Number(value.limitBytes)
  if (!Number.isSafeInteger(offsetBytes) || offsetBytes < 0 ||
      !Number.isSafeInteger(limitBytes) || limitBytes < 1 || limitBytes > APPROVAL_CONTENT_PAGE_BYTES) {
    throw new LocalApiRouteError(400, 'invalid_request', 'approval content offset or page size is invalid')
  }
  return { id: value.id, offsetBytes, limitBytes }
}

function splitApprovalContent(value: string): string[] {
  const chunks: string[] = []
  for (let offset = 0; offset < value.length;) {
    let end = Math.min(value.length, offset + APPROVAL_CONTENT_CHUNK_CHARS)
    if (end < value.length) {
      const last = value.charCodeAt(end - 1)
      const next = value.charCodeAt(end)
      if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) end--
    }
    chunks.push(value.slice(offset, end))
    offset = end
  }
  return chunks
}

/** Full approval content is delivered in bounded, redacted chunks. */
export function createApprovalContentReadRoutes(ctx: Context): Readonly<Record<string, LocalApiHandler>> {
  return {
    '/api/v1/approvals/content': async ({ request }) => {
      const query = approvalContentQuery(request.query)
      const pending = ctx.policy.pendingApproval(query.id)
      if (!pending) throw new LocalApiRouteError(404, 'not_found', 'active approval was not found')
      const safeInput = ctx.egress.redactValue(pending.input)
      const serialized = JSON.stringify(safeInput)
      if (typeof serialized !== 'string') throw new LocalApiRouteError(500, 'internal_error', 'approval snapshot could not be serialized')
      const bytes = Buffer.from(serialized, 'utf8')
      if (bytes.byteLength > APPROVAL_CONTENT_MAX_BYTES) throw new LocalApiRouteError(413, 'payload_too_large', 'approval snapshot exceeds the review limit')
      if (query.offsetBytes > bytes.byteLength ||
          (query.offsetBytes < bytes.byteLength && query.offsetBytes > 0 && (bytes[query.offsetBytes]! & 0xc0) === 0x80)) {
        throw new LocalApiRouteError(400, 'invalid_request', 'approval content offset is not a UTF-8 boundary')
      }
      let end = Math.min(bytes.byteLength, query.offsetBytes + query.limitBytes)
      while (end > query.offsetBytes && end < bytes.byteLength && (bytes[end]! & 0xc0) === 0x80) end--
      const content = bytes.subarray(query.offsetBytes, end).toString('utf8')
      return {
        id: query.id,
        offsetBytes: query.offsetBytes,
        totalBytes: bytes.byteLength,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        chunks: splitApprovalContent(content),
        ...(end < bytes.byteLength ? { nextOffsetBytes: end } : {}),
      }
    },
  }
}
