import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BUDGET_RESERVATION_MIGRATIONS } from '../src/bundles/app-core/budgets.js'
import { SQLiteDatabase } from '../src/util/sqlite.js'
import { ApprovalConflictError, SQLiteApprovalStore, type ApprovalSnapshot } from '../src/server/approval-store.js'

const dirs: string[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-ui-approvals-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function request(id = 'approval-1'): ApprovalSnapshot {
  return {
    id,
    sessionId: 'session-1',
    actor: 'agent-loop',
    tool: 'write_file',
    class: 'real-fs-write',
    reason: 'low confidence',
    input: { path: 'src/example.ts', content: 'example' },
    score: 0.4,
    requestedAt: new Date(1_000).toISOString(),
  }
}

describe('SQLite policy approval store', () => {
  it('extends the shared per-project SQLite migration ledger', async () => {
    const path = join(temp(), 'state.sqlite')
    const legacy = new SQLiteDatabase(path, BUDGET_RESERVATION_MIGRATIONS.slice(0, 8))
    await legacy.apply(await legacy.plan())
    const store = new SQLiteApprovalStore(path, { now: () => 1_500 })
    const created = await store.create('project-a', 'owner-a', request(), new Date(10_000).toISOString())
    expect(created).toMatchObject({ status: 'pending', version: 1, ownerId: 'owner-a' })
    const current = new SQLiteDatabase(path, BUDGET_RESERVATION_MIGRATIONS)
    await expect(current.plan()).resolves.toMatchObject({ currentVersion: 18, targetVersion: 18, pending: [] })
  })

  it('stores an immutable bounded snapshot and isolates inbox pages by project and owner', async () => {
    const store = new SQLiteApprovalStore(join(temp(), 'state.sqlite'), { now: () => 1_500 })
    const mutableInput = { path: 'src/example.ts', content: 'example' }
    const snapshot = { ...request(), input: mutableInput }
    await store.create('project-a', 'owner-a', snapshot, new Date(10_000).toISOString())
    mutableInput.content = 'changed after persistence'
    await store.create('project-a', 'owner-a', request('approval-2'), new Date(10_000).toISOString())
    await store.create('project-a', 'owner-b', request('approval-3'), new Date(10_000).toISOString())
    await store.create('project-b', 'owner-a', request('approval-4'), new Date(10_000).toISOString())

    const page = await store.page('project-a', 'owner-a', { limit: 1 })
    expect(page.items).toHaveLength(1)
    expect(page.nextCursor).toBeTruthy()
    expect(page.items[0]!.request.id).toBe('approval-2')
    expect(page.items[0]!.request.input).toEqual({ path: 'src/example.ts', content: 'example' })
    const metadataPage = await store.pageMetadata('project-a', 'owner-a', { limit: 1 })
    expect(metadataPage.items[0]!.request.id).toBe(page.items[0]!.request.id)
    expect(metadataPage.items[0]!.request.input).toBeNull()
    const next = await store.page('project-a', 'owner-a', { limit: 1, cursor: page.nextCursor })
    expect(next.items).toHaveLength(1)
    expect(next.items[0]!.request.id).toBe('approval-1')
    expect(next.items[0]!.request.input).toEqual({ path: 'src/example.ts', content: 'example' })
    await expect(store.page('project-a', 'owner-b')).resolves.toMatchObject({ items: [{ request: { id: 'approval-3' } }] })
    await expect(store.page('project-b', 'owner-a')).resolves.toMatchObject({ items: [{ request: { id: 'approval-4' } }] })
    await expect(store.page('project-a', 'owner-a', { limit: 51 })).rejects.toThrow(/limit/)
  })

  it('stores and approves a 90 KB write with content separated and SHA-256 bound', async () => {
    const path = join(temp(), 'state.sqlite')
    const store = new SQLiteApprovalStore(path, { now: () => 1_500 })
    const content = 'x'.repeat(90_000)
    const created = await store.create('project-a', 'owner-a', {
      ...request(),
      input: { path: 'src/large.ts', content },
    }, new Date(10_000).toISOString())
    expect((created.request.input as { content: string }).content).toBe(content)
    const db = new SQLiteDatabase(path, BUDGET_RESERVATION_MIGRATIONS)
    await expect(db.read((connection) => {
      const statement = connection.prepare('SELECT length(input_json) AS size, input_sha256, input_bytes FROM policy_approval_content WHERE approval_id = ?')
      try {
        statement.bind(['approval-1'])
        expect(statement.step()).toBe(true)
        const row = statement.getAsObject() as { size: number; input_sha256: string; input_bytes: number }
        expect(row.size).toBeGreaterThan(90_000)
        expect(row.input_bytes).toBeGreaterThan(90_000)
        expect(row.input_sha256).toMatch(/^[a-f0-9]{64}$/)
      } finally { statement.free() }
    })).resolves.toBeUndefined()
    await expect(store.resolve('project-a', 'owner-a', 'approval-1', 1, { approve: true, by: 'reviewer' }))
      .resolves.toMatchObject({ status: 'approved', request: { input: { path: 'src/large.ts', content } } })
  })

  it('refuses approval when the separately stored content no longer matches its hash', async () => {
    const path = join(temp(), 'state.sqlite')
    const store = new SQLiteApprovalStore(path, { now: () => 1_500 })
    await store.create('project-a', 'owner-a', request(), new Date(10_000).toISOString())
    const db = new SQLiteDatabase(path, BUDGET_RESERVATION_MIGRATIONS)
    await db.transaction((connection) => {
      connection.run("UPDATE policy_approval_content SET input_json = ? WHERE approval_id = ?", ['{"path":"tampered"}', 'approval-1'])
    })
    await expect(store.resolve('project-a', 'owner-a', 'approval-1', 1, { approve: true, by: 'reviewer' }))
      .rejects.toThrow(/content hash mismatch/)
  })

  it('resolves once with actor attribution and rejects stale or repeated decisions', async () => {
    const store = new SQLiteApprovalStore(join(temp(), 'state.sqlite'), { now: () => 1_500 })
    await store.create('project-a', 'owner-a', request(), new Date(10_000).toISOString())
    const approved = await store.resolve('project-a', 'owner-a', 'approval-1', 1, { approve: true, by: 'local-user', note: 'reviewed' })
    expect(approved).toMatchObject({
      status: 'approved',
      version: 2,
      decision: { approve: true, by: 'local-user', note: 'reviewed' },
    })
    await expect(store.resolve('project-a', 'owner-a', 'approval-1', 1, { approve: false, by: 'local-user' }))
      .rejects.toBeInstanceOf(ApprovalConflictError)
    await expect(store.resolve('project-a', 'owner-b', 'approval-1', 1, { approve: true, by: 'local-user' }))
      .rejects.toThrow(/not found/)
  })

  it('pages terminal approval history within each process owner and excludes pending decisions', async () => {
    const store = new SQLiteApprovalStore(join(temp(), 'state.sqlite'), { now: () => 1_500 })
    await store.create('project-a', 'owner-a', request(), new Date(10_000).toISOString())
    await store.create('project-a', 'owner-a', request('approval-3'), new Date(10_000).toISOString())
    await store.create('project-a', 'owner-b', request('approval-2'), new Date(10_000).toISOString())
    await store.create('project-a', 'owner-b', request('approval-4'), new Date(10_000).toISOString())
    await store.resolve('project-a', 'owner-a', 'approval-1', 1, { approve: true, by: 'reviewer' })
    await store.resolve('project-a', 'owner-a', 'approval-3', 1, { approve: false, by: 'reviewer' })
    await store.resolve('project-a', 'owner-b', 'approval-2', 1, { approve: false, by: 'reviewer' })
    const page = await store.history('project-a', 'owner-a', { limit: 1 })
    expect(page.items).toHaveLength(1)
    expect(page.items[0]!.status).toBe('denied')
    expect(page.nextCursor).toBeTruthy()
    await expect(store.history('project-a', 'owner-a', { limit: 1, cursor: page.nextCursor })).resolves.toMatchObject({ items: [{ status: 'approved' }] })
    await expect(store.history('project-a', 'owner-b')).resolves.toMatchObject({ items: [{ status: 'denied' }] })
    await expect(store.history('project-a', 'owner-a', { status: 'pending' as never })).rejects.toThrow(/terminal/)
  })

  it('expires approvals atomically and refuses decisions after expiry', async () => {
    let now = 1_500
    const store = new SQLiteApprovalStore(join(temp(), 'state.sqlite'), { now: () => now })
    await store.create('project-a', 'owner-a', request(), new Date(2_000).toISOString())
    now = 2_001
    await expect(store.resolve('project-a', 'owner-a', 'approval-1', 1, { approve: true, by: 'local-user' }))
      .rejects.toBeInstanceOf(ApprovalConflictError)
    await expect(store.get('project-a', 'owner-a', 'approval-1')).resolves.toMatchObject({ status: 'expired', version: 2 })
    await expect(store.expirePending('project-a', 'owner-a')).resolves.toEqual([])
  })

  it('expires overdue pending rows across owners within the project scope', async () => {
    let now = 1_500
    const store = new SQLiteApprovalStore(join(temp(), 'state.sqlite'), { now: () => now })
    await store.create('project-a', 'owner-a', request(), new Date(2_000).toISOString())
    await store.create('project-a', 'owner-b', request('approval-2'), new Date(2_000).toISOString())
    now = 2_001
    await expect(store.expirePending('project-a', 'owner-a')).resolves.toMatchObject([{ status: 'expired', request: { id: 'approval-1' }, version: 2 }])
    await expect(store.get('project-a', 'owner-b', 'approval-2')).resolves.toMatchObject({ status: 'expired', version: 2 })
  })
})
