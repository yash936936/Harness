import type { SQLiteWorkspaceStore } from '../bundles/app-core/workspaces.js'
import type { SQLiteWorkspaceSnapshotStore } from '../bundles/app-core/workspace-snapshots.js'
import { LocalApiRouteError, type LocalApiHandler } from './local-api.js'

function workspaceId(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._:-]{1,256}$/.test(value)) throw new LocalApiRouteError(400, 'invalid_request', 'workspaceId is invalid')
  return value
}
export function createWorkspaceReadRoutes(workspaces: SQLiteWorkspaceStore, snapshots: SQLiteWorkspaceSnapshotStore, projectId: string): Readonly<Record<string, LocalApiHandler>> {
  return {
    '/api/v1/workspaces': async ({ request }) => {
      if (Object.keys(request.query ?? {}).some((key) => key !== 'limit')) throw new LocalApiRouteError(400, 'invalid_request', 'workspace query contains an unsupported field')
      const limit = request.query?.limit === undefined ? 25 : Number(request.query.limit)
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new LocalApiRouteError(400, 'invalid_request', 'workspace page limit must be from 1 to 50')
      return { items: await workspaces.listSessions(projectId, undefined, limit) }
    },
    '/api/v1/workspaces/detail': async ({ request }) => {
      const query = request.query ?? {}
      if (Object.keys(query).length !== 1) throw new LocalApiRouteError(400, 'invalid_request', 'workspace detail requires only workspaceId')
      const id = workspaceId(query.workspaceId)
      const session = await workspaces.getSession(id)
      if (!session || session.projectId !== projectId) throw new LocalApiRouteError(404, 'not_found', 'workspace session was not found')
      return { session }
    },
    '/api/v1/workspaces/snapshots': async ({ request }) => {
      const query = request.query ?? {}
      if (Object.keys(query).some((key) => !['workspaceId', 'limit'].includes(key))) throw new LocalApiRouteError(400, 'invalid_request', 'workspace snapshot query contains an unsupported field')
      const id = workspaceId(query.workspaceId)
      const session = await workspaces.getSession(id)
      if (!session || session.projectId !== projectId) throw new LocalApiRouteError(404, 'not_found', 'workspace session was not found')
      const limit = query.limit === undefined ? 20 : Number(query.limit)
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new LocalApiRouteError(400, 'invalid_request', 'workspace snapshot limit must be from 1 to 50')
      const items = await snapshots.list(id, limit)
      return { workspaceId: id, items: items.map((manifest) => ({
        snapshotId: manifest.snapshotId,
        createdAt: manifest.createdAt,
        totalBytes: manifest.totalBytes,
        manifestSha256: manifest.manifestSha256,
        entryCount: manifest.entries.length,
        fileCount: manifest.entries.filter((entry) => entry.kind === 'file').length,
      })) }
    },
  }
}
