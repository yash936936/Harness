import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SQLiteWorkspaceStore } from '../src/bundles/app-core/workspaces.js'
import { SQLiteWorkspaceSnapshotStore } from '../src/bundles/app-core/workspace-snapshots.js'
import { createWorkspaceReadRoutes } from '../src/server/workspace-routes.js'

const dirs: string[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-workspace-routes-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('workspace read routes', () => {
  it('exposes project-scoped lifecycle metadata and bounded snapshot summaries', async () => {
    const path = join(temp(), 'state.sqlite')
    const workspaces = new SQLiteWorkspaceStore(path)
    const snapshots = new SQLiteWorkspaceSnapshotStore(path)
    const createdAt = new Date(Date.now() + 1_000).toISOString()
    const expiresAt = new Date(Date.now() + 60_000).toISOString()
    await workspaces.createSession({
      workspaceId: 'workspace-a', projectId: 'project-a', taskId: 'task-a', sessionId: 'session-a',
      provider: 'vercel', ownerId: 'owner-a', state: 'creating', leaseId: 'lease-a', fencingToken: 1,
      createdAt, expiresAt, idempotencyKey: 'workspace-create-1',
    })
    const routes = createWorkspaceReadRoutes(workspaces, snapshots, 'project-a')
    await expect(routes['/api/v1/workspaces']!({ request: { method: 'GET', path: '/api/v1/workspaces', query: { limit: '10' } } }))
      .resolves.toMatchObject({ items: [{ workspaceId: 'workspace-a', state: 'creating', fencingToken: 1 }] })
    await expect(routes['/api/v1/workspaces/detail']!({ request: { method: 'GET', path: '/api/v1/workspaces/detail', query: { workspaceId: 'workspace-a' } } }))
      .resolves.toMatchObject({ session: { workspaceId: 'workspace-a', projectId: 'project-a' } })
    await expect(routes['/api/v1/workspaces/snapshots']!({ request: { method: 'GET', path: '/api/v1/workspaces/snapshots', query: { workspaceId: 'workspace-a' } } }))
      .resolves.toMatchObject({ workspaceId: 'workspace-a', items: [] })
  })

  it('does not reveal workspaces from another project', async () => {
    const path = join(temp(), 'state.sqlite')
    const workspaces = new SQLiteWorkspaceStore(path)
    const snapshots = new SQLiteWorkspaceSnapshotStore(path)
    const createdAt = new Date(Date.now() + 1_000).toISOString()
    const expiresAt = new Date(Date.now() + 60_000).toISOString()
    await workspaces.createSession({
      workspaceId: 'workspace-other', projectId: 'project-b', taskId: 'task-b', sessionId: 'session-b',
      provider: 'vercel', ownerId: 'owner-b', state: 'creating', leaseId: 'lease-b', fencingToken: 1,
      createdAt, expiresAt, idempotencyKey: 'workspace-create-b',
    })
    const routes = createWorkspaceReadRoutes(workspaces, snapshots, 'project-a')
    await expect(routes['/api/v1/workspaces/detail']!({ request: { method: 'GET', path: '/api/v1/workspaces/detail', query: { workspaceId: 'workspace-other' } } }))
      .rejects.toThrow(/not found/)
  })
})
