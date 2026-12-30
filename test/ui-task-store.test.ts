import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SQLiteTaskStore, TaskConflictError } from '../src/server/task-store.js'
import { BUDGET_RESERVATION_MIGRATIONS } from '../src/bundles/app-core/budgets.js'
import { SQLiteDatabase } from '../src/util/sqlite.js'

const dirs: string[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-ui-tasks-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function input(overrides: Partial<Parameters<SQLiteTaskStore['create']>[0]> = {}) {
  return {
    projectId: 'project-a',
    sessionId: 'session-a',
    idempotencyKey: 'request-one',
    prompt: 'Inspect the application',
    ...overrides,
  }
}

describe('SQLite UI task store', () => {
  it('extends the existing per-project SQLite migration ledger without a second database schema', async () => {
    const path = join(temp(), 'state.sqlite')
    const legacy = new SQLiteDatabase(path, BUDGET_RESERVATION_MIGRATIONS.slice(0, 8))
    await legacy.apply(await legacy.plan())
    const tasks = new SQLiteTaskStore(path)
    const created = await tasks.create(input())
    expect(created.task.status).toBe('queued')
    const current = new SQLiteDatabase(path, BUDGET_RESERVATION_MIGRATIONS)
    await expect(current.plan()).resolves.toMatchObject({ currentVersion: 20, targetVersion: 20, pending: [] })
  })
  it('preserves legacy task rows while migrating the approval-waiting status constraint', async () => {
    const path = join(temp(), 'state.sqlite')
    const legacy = new SQLiteDatabase(path, BUDGET_RESERVATION_MIGRATIONS.slice(0, 15))
    await legacy.apply(await legacy.plan())
    await legacy.transaction((db) => db.run(
      'INSERT INTO ui_tasks (task_id, project_id, session_id, idempotency_key, request_hash, status, prompt, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ['11111111-1111-4111-8111-111111111111', 'project-a', 'session-a', 'legacy-task', 'a'.repeat(64), 'running', 'legacy prompt', 1, 2, 2],
    ))
    const store = new SQLiteTaskStore(path)
    await expect(store.get('project-a', '11111111-1111-4111-8111-111111111111')).resolves.toMatchObject({ status: 'running', prompt: 'legacy prompt', version: 2 })
    await expect(store.transition({ projectId: 'project-a', taskId: '11111111-1111-4111-8111-111111111111', expectedVersion: 2, to: 'waiting_approval' }))
      .resolves.toMatchObject({ status: 'waiting_approval', version: 3 })
  })

  it('stores full write diffs and pages them on UTF-8 boundaries', async () => {
    const store = new SQLiteTaskStore(join(temp(), 'state.sqlite'))
    const task = (await store.create(input({ idempotencyKey: 'diff-task', sessionId: 'diff-session' }))).task
    const diff = `--- a/src/emoji.ts\n+++ b/src/emoji.ts\n-const before = '🙂';\n+const after = '🚀';\n`.repeat(30)
    const summary = {
      path: 'src/emoji.ts', operation: 'edit', beforeSha256: 'a'.repeat(64), afterSha256: 'b'.repeat(64),
      beforeBytes: 10, afterBytes: 11, diffPreview: diff.slice(0, 350), diffPreviewTruncated: true,
      diffBytes: Buffer.byteLength(diff, 'utf8'), diffTruncated: false,
    }
    await expect(store.appendTimelineEvent('project-a', {
      sessionId: 'diff-session', seq: 1, ts: new Date().toISOString(), type: 'file.change',
    }, summary, diff)).resolves.toBe(true)
    const first = await store.readDiffPage('project-a', task.id, 1, 0, 128)
    expect(first?.offsetBytes).toBe(0)
    expect(first?.nextOffsetBytes).toBeDefined()
    const second = await store.readDiffPage('project-a', task.id, 1, first!.nextOffsetBytes!, 128)
    expect(second?.offsetBytes).toBe(first!.nextOffsetBytes)
    const pages = [first!.content, second!.content]
    let offset = second!.nextOffsetBytes
    while (offset !== undefined) {
      const page = await store.readDiffPage('project-a', task.id, 1, offset, 128)
      expect(page?.sha256).toBe(first!.sha256)
      pages.push(page!.content)
      offset = page!.nextOffsetBytes
    }
    const reconstructed = pages.join('')
    expect(reconstructed).toBe(diff)
    expect(createHash('sha256').update(reconstructed, 'utf8').digest('hex')).toBe(first!.sha256)
  })

  it('creates once for an idempotency key and rejects changed payload reuse', async () => {
    const store = new SQLiteTaskStore(join(temp(), 'state.sqlite'))
    const request = input()
    const first = await store.create(request)
    const replay = await store.create({ ...request, sessionId: 'a-new-generated-session' })
    expect(first.created).toBe(true)
    expect(replay).toEqual({ task: first.task, created: false })
    await expect(store.create({ ...request, prompt: 'Different request' })).rejects.toBeInstanceOf(TaskConflictError)
  })

  it('permits multiple terminal tasks per session but enforces one active task at a time', async () => {
    const store = new SQLiteTaskStore(join(temp(), 'state.sqlite'))
    const first = (await store.create(input({ idempotencyKey: 'session-one' }))).task
    await expect(store.create(input({ idempotencyKey: 'session-two' }))).rejects.toBeInstanceOf(TaskConflictError)
    await store.requestCancel(first.projectId, first.id, first.version)
    const next = await store.create(input({ idempotencyKey: 'session-two' }))
    expect(next.task.sessionId).toBe(first.sessionId)
    expect(next.created).toBe(true)
    await expect(store.create(input({ projectId: 'project-b', idempotencyKey: 'other-project' }))).resolves.toMatchObject({ created: true })
  })

  it('isolates tasks by project and returns bounded keyset pages', async () => {
    const store = new SQLiteTaskStore(join(temp(), 'state.sqlite'), { now: () => 1000 })
    const a = await store.create(input({ idempotencyKey: 'a' }))
    const b = await store.create(input({ idempotencyKey: 'b', sessionId: 'session-b' }))
    await store.create(input({ projectId: 'project-b', idempotencyKey: 'other-project' }))
    await expect(store.get('project-b', a.task.id)).resolves.toBeUndefined()
    const page = await store.page('project-a', { limit: 1 })
    expect(page.items).toHaveLength(1)
    expect(page.nextCursor).toBeTruthy()
    const next = await store.page('project-a', { limit: 1, cursor: page.nextCursor })
    expect(next.items).toHaveLength(1)
    expect(new Set([page.items[0]!.id, next.items[0]!.id])).toEqual(new Set([a.task.id, b.task.id]))
    await expect(store.page('project-a', { limit: 51 })).rejects.toThrow(/limit/)
    await expect(store.page('project-a', { cursor: 'not a cursor' })).rejects.toThrow(/cursor/)
  })

  it('stores redacted timeline summaries and pages them by session sequence', async () => {
    const store = new SQLiteTaskStore(join(temp(), 'state.sqlite'))
    const { task } = await store.create(input())
    const first = { sessionId: task.sessionId, seq: 1, ts: task.createdAt, type: 'plan.created', actor: 'orchestrator' }
    await expect(store.appendTimelineEvent(task.projectId, first, { subtaskCount: 2 })).resolves.toBe(true)
    await expect(store.appendTimelineEvent(task.projectId, first, { subtaskCount: 2 })).resolves.toBe(false)
    await store.appendTimelineEvent(task.projectId, { ...first, seq: 2, type: 'tool.call' }, { name: 'write_file' })
    await store.appendTimelineEvent(task.projectId, { ...first, seq: 3, type: 'task.completed' }, { taskId: task.id })
    const page = await store.pageTimeline(task.projectId, task.id, { limit: 2 })
    expect(page).toMatchObject({ items: [{ seq: 1, type: 'plan.created', summary: { subtaskCount: 2 } }, { seq: 2, type: 'tool.call' }], nextAfterSeq: 2 })
    await expect(store.pageTimeline(task.projectId, task.id, { limit: 2, afterSeq: page.nextAfterSeq }))
      .resolves.toMatchObject({ items: [{ seq: 3, type: 'task.completed' }] })
    await expect(store.appendTimelineEvent(task.projectId, { ...first, seq: 4, type: 'task.failed' }, { error: 'no' })).resolves.toBe(false)
  })

  it('uses versioned compare-and-set transitions and refuses illegal terminal changes', async () => {
    const store = new SQLiteTaskStore(join(temp(), 'state.sqlite'))
    const { task } = await store.create(input())
    const running = await store.transition({ projectId: task.projectId, taskId: task.id, expectedVersion: 1, to: 'running' })
    expect(running).toMatchObject({ status: 'running', version: 2 })
    await expect(store.transition({ projectId: task.projectId, taskId: task.id, expectedVersion: 1, to: 'failed' }))
      .rejects.toBeInstanceOf(TaskConflictError)
    const complete = await store.transition({ projectId: task.projectId, taskId: task.id, expectedVersion: 2, to: 'completed', result: 'Finished' })
    expect(complete).toMatchObject({ status: 'completed', result: 'Finished', version: 3 })
    await expect(store.transition({ projectId: task.projectId, taskId: task.id, expectedVersion: 3, to: 'running' }))
      .rejects.toBeInstanceOf(TaskConflictError)
  })

  it('tracks approval waits durably and returns to running only after approval', async () => {
    const store = new SQLiteTaskStore(join(temp(), 'state.sqlite'))
    const { task } = await store.create(input())
    await store.transition({ projectId: task.projectId, taskId: task.id, expectedVersion: 1, to: 'running' })
    const ts = new Date().toISOString()
    await expect(store.appendTimelineEvent(task.projectId, { sessionId: task.sessionId, seq: 1, ts, type: 'approval.pending' }, { id: 'ap-00000000-0000-0000-0000-000000000001', tool: 'write_file' })).resolves.toBe(true)
    await expect(store.get(task.projectId, task.id)).resolves.toMatchObject({ status: 'waiting_approval', version: 3 })
    await expect(store.appendTimelineEvent(task.projectId, { sessionId: task.sessionId, seq: 2, ts: new Date(Date.now() + 1).toISOString(), type: 'approval.resolved' }, { id: 'ap-00000000-0000-0000-0000-000000000001', outcome: 'approved' })).resolves.toBe(true)
    await expect(store.get(task.projectId, task.id)).resolves.toMatchObject({ status: 'running', version: 4 })
  })

  it.each(['denied', 'timeout'])('returns to running after a %s approval so the task can finish', async (outcome) => {
    const store = new SQLiteTaskStore(join(temp(), 'state.sqlite'))
    const { task } = await store.create(input())
    await store.transition({ projectId: task.projectId, taskId: task.id, expectedVersion: 1, to: 'running' })
    const id = 'ap-00000000-0000-0000-0000-000000000002'
    await store.appendTimelineEvent(task.projectId, { sessionId: task.sessionId, seq: 1, ts: new Date().toISOString(), type: 'approval.pending' }, { id, tool: 'write_file' })
    await store.appendTimelineEvent(task.projectId, { sessionId: task.sessionId, seq: 2, ts: new Date().toISOString(), type: 'approval.resolved' }, { id, outcome })
    await expect(store.get(task.projectId, task.id)).resolves.toMatchObject({ status: 'running' })
  })

  it('restores the session mapping for a task waiting on approval when paging tasks', async () => {
    const path = join(temp(), 'state.sqlite')
    const first = new SQLiteTaskStore(path)
    const { task } = await first.create(input())
    await first.transition({ projectId: task.projectId, taskId: task.id, expectedVersion: 1, to: 'running' })
    await first.transition({ projectId: task.projectId, taskId: task.id, expectedVersion: 2, to: 'waiting_approval' })

    const restartedProjection = new SQLiteTaskStore(path)
    await expect(restartedProjection.page(task.projectId)).resolves.toMatchObject({
      items: [{ id: task.id, status: 'waiting_approval' }],
    })
    await expect(restartedProjection.appendTimelineEvent(task.projectId, {
      sessionId: task.sessionId, seq: 1, ts: new Date().toISOString(), type: 'approval.pending',
    }, { approvalId: 'approval-a' })).resolves.toBe(true)
  })

  it('cancels queued tasks immediately and requests cancellation for running tasks', async () => {
    const store = new SQLiteTaskStore(join(temp(), 'state.sqlite'))
    const queued = (await store.create(input())).task
    await expect(store.requestCancel(queued.projectId, queued.id, queued.version)).resolves.toMatchObject({ status: 'cancelled', version: 2 })
    const running = (await store.create(input({ idempotencyKey: 'request-two', sessionId: 'session-b' }))).task
    await store.transition({ projectId: running.projectId, taskId: running.id, expectedVersion: running.version, to: 'running' })
    await expect(store.requestCancel(running.projectId, running.id, 2)).resolves.toMatchObject({ status: 'cancel_requested', version: 3 })
    await expect(store.requestCancel(running.projectId, running.id, 2)).rejects.toBeInstanceOf(TaskConflictError)
    const waiting = (await store.create(input({ idempotencyKey: 'request-three', sessionId: 'session-c' }))).task
    await store.transition({ projectId: waiting.projectId, taskId: waiting.id, expectedVersion: waiting.version, to: 'running' })
    await store.transition({ projectId: waiting.projectId, taskId: waiting.id, expectedVersion: 2, to: 'waiting_approval' })
    await expect(store.requestCancel(waiting.projectId, waiting.id, 3)).resolves.toMatchObject({ status: 'cancel_requested', version: 4 })
  })

  it('marks non-terminal work interrupted on restart instead of replaying side effects', async () => {
    const path = join(temp(), 'state.sqlite')
    const first = new SQLiteTaskStore(path)
    const queued = (await first.create(input())).task
    const running = (await first.create(input({ idempotencyKey: 'request-two', sessionId: 'session-b' }))).task
    await first.transition({ projectId: running.projectId, taskId: running.id, expectedVersion: running.version, to: 'running' })
    const waiting = (await first.create(input({ idempotencyKey: 'request-three', sessionId: 'session-c' }))).task
    await first.transition({ projectId: waiting.projectId, taskId: waiting.id, expectedVersion: waiting.version, to: 'running' })
    await first.transition({ projectId: waiting.projectId, taskId: waiting.id, expectedVersion: 2, to: 'waiting_approval' })
    const restarted = new SQLiteTaskStore(path)
    await expect(restarted.recoverInterrupted('project-a')).resolves.toBe(3)
    await expect(restarted.get('project-a', queued.id)).resolves.toMatchObject({ status: 'interrupted', version: 2 })
    await expect(restarted.get('project-a', running.id)).resolves.toMatchObject({ status: 'interrupted', version: 3 })
    await expect(restarted.get('project-a', waiting.id)).resolves.toMatchObject({ status: 'interrupted', version: 4 })
    await expect(restarted.recoverInterrupted('project-a')).resolves.toBe(0)
  })
})
