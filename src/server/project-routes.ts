import { basename } from 'node:path'
import type { Context } from 'cordis'
import { LIST_TOOL, SEARCH_TOOL } from '../bundles/retrieval-tools/index.js'
import { LocalApiRouteError, type LocalApiHandler } from './local-api.js'

function queryRecord(query: Readonly<Record<string, string>> | undefined): Readonly<Record<string, string>> {
  return query ?? {}
}
function validatePath(value: string | undefined): void {
  if (value !== undefined && (!value.trim() || value.length > 1_024 || value.includes('\0'))) {
    throw new LocalApiRouteError(400, 'invalid_request', 'project path is invalid')
  }
}
const PROJECT_RESPONSE_TEXT_LIMIT = 4_096

function boundedContent(value: unknown): { content: string; truncated: boolean; bounded: true } {
  const content = String(value)
  return { content: content.slice(0, PROJECT_RESPONSE_TEXT_LIMIT), truncated: content.length > PROJECT_RESPONSE_TEXT_LIMIT, bounded: true }
}

function toolFailure(errorKind: string | undefined): never {
  if (errorKind === 'denied') throw new LocalApiRouteError(403, 'forbidden', 'project retrieval was denied by policy')
  if (errorKind === 'invalid_input') throw new LocalApiRouteError(400, 'invalid_request', 'project retrieval input is invalid')
  if (errorKind === 'unknown_tool') throw new LocalApiRouteError(503, 'internal_error', 'project retrieval is unavailable in the active profile')
  throw new LocalApiRouteError(503, 'internal_error', 'project retrieval failed')
}

export function createProjectReadRoutes(ctx: Context, projectRoot: string, projectId: string): Readonly<Record<string, LocalApiHandler>> {
  return {
    '/api/v1/projects/current': async ({ request }) => {
      if (Object.keys(queryRecord(request.query)).length) throw new LocalApiRouteError(400, 'invalid_request', 'project detail does not accept query parameters')
      return { projectId, name: basename(projectRoot), profile: 'coding', retrieval: ctx.tools.has(LIST_TOOL) && ctx.tools.has(SEARCH_TOOL) }
    },
    '/api/v1/projects/files': async ({ request }) => {
      const query = queryRecord(request.query)
      if (Object.keys(query).some((key) => key !== 'path')) throw new LocalApiRouteError(400, 'invalid_request', 'project file query contains an unsupported field')
      const path = query.path
      validatePath(path)
      if (!ctx.tools.has(LIST_TOOL)) throw new LocalApiRouteError(503, 'internal_error', 'project file listing is unavailable in the active profile')
      const result = await ctx.tools.call(LIST_TOOL, { ...(path ? { path } : {}) }, { sessionId: ctx.log.create(), actor: 'ui-project-browser' })
      if (!result.ok) return toolFailure(result.errorKind)
      return { path: path ?? '.', ...boundedContent(result.content) }
    },
    '/api/v1/projects/search': async ({ request }) => {
      const query = queryRecord(request.query)
      if (Object.keys(query).some((key) => !['query', 'path', 'k'].includes(key)) ||
          typeof query.query !== 'string' || !query.query.trim() || query.query.length > 500) {
        throw new LocalApiRouteError(400, 'invalid_request', 'project search requires a query of 1 to 500 characters')
      }
      validatePath(query.path)
      const k = query.k === undefined ? 8 : Number(query.k)
      if (!Number.isSafeInteger(k) || k < 1 || k > 20) throw new LocalApiRouteError(400, 'invalid_request', 'project search result count must be from 1 to 20')
      if (!ctx.tools.has(SEARCH_TOOL)) throw new LocalApiRouteError(503, 'internal_error', 'project search is unavailable in the active profile')
      const result = await ctx.tools.call(SEARCH_TOOL, { query: query.query, ...(query.path ? { path: query.path } : {}), k }, { sessionId: ctx.log.create(), actor: 'ui-project-browser' })
      if (!result.ok) return toolFailure(result.errorKind)
      return { query: query.query, path: query.path ?? '.', k, ...boundedContent(result.content) }
    },
  }
}
