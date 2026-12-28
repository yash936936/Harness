import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SQLiteSessionIndexStore } from '../src/server/session-index-store.js'

const dirs: string[] = []
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), 'harness-session-index-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('SQLite session index', () => {
  it('indexes redacted event metadata with bounded keyset session and event pages', async () => {
    const store = new SQLiteSessionIndexStore(join(temp(), 'state.sqlite'))
    const first = { sessionId: 'session-a', seq: 1, ts: '2026-12-27T10:00:00.000Z', type: 'task.started', data: {}, actor: 'ui-task' }
    await expect(store.append('project-a', first, { taskId: 'task-a' })).resolves.toBe(true)
    await expect(store.append('project-a', first, { taskId: 'task-a' })).resolves.toBe(false)
    await store.append('project-a', { ...first, seq: 2, ts: '2026-12-27T10:00:01.000Z', type: 'tool.call' }, { name: 'write_file' })
    await store.append('project-a', { ...first, sessionId: 'session-b', seq: 1, ts: '2026-12-27T10:01:00.000Z', type: 'session.started' }, {})
    await store.append('project-b', { ...first, sessionId: 'session-c' }, {})

    const page = await store.page('project-a', { limit: 1 })
    expect(page.items).toMatchObject([{ sessionId: 'session-b', eventCount: 1, lastEventType: 'session.started' }])
    expect(page.nextCursor).toBeTruthy()
    await expect(store.page('project-a', { limit: 1, cursor: page.nextCursor })).resolves.toMatchObject({
      items: [{ sessionId: 'session-a', eventCount: 2, lastSeq: 2 }],
    })

    const events = await store.pageEvents('project-a', 'session-a', { limit: 1 })
    expect(events).toMatchObject({ items: [{ seq: 1, type: 'task.started', summary: { taskId: 'task-a' } }], nextAfterSeq: 1 })
    await expect(store.pageEvents('project-a', 'session-a', { limit: 1, afterSeq: 1 }))
      .resolves.toMatchObject({ items: [{ seq: 2, type: 'tool.call', summary: { name: 'write_file' } }] })
    await expect(store.get('project-b', 'session-a')).resolves.toBeUndefined()
  }, 15_000)

  it('prunes old indexed events on a bounded cadence and reports the retained history boundary', async () => {
    const store = new SQLiteSessionIndexStore(join(temp(), 'state.sqlite'))
    const event = { sessionId: 'long-session', ts: '2026-12-27T10:00:00.000Z', type: 'tool.call', data: {} }
    await store.append('project-a', { ...event, seq: 1 }, { name: 'first' })
    await store.append('project-a', { ...event, seq: 1_000 }, { name: 'middle' })
    await store.append('project-a', { ...event, seq: 1_100 }, { name: 'latest' })
    const page = await store.pageEvents('project-a', 'long-session', { limit: 10 })
    expect(page.items.map((item) => item.seq)).toEqual([1_000, 1_100])
    expect(page.truncatedBeforeSeq).toBe(999)
    await expect(store.get('project-a', 'long-session')).resolves.toMatchObject({ eventCount: 3, lastSeq: 1_100 })
  })

  it('persists and validates the JSONL byte checkpoint for each indexed event', async () => {
    const store = new SQLiteSessionIndexStore(join(temp(), 'state.sqlite'))
    const event = { sessionId: 'offset-session', seq: 1, ts: '2026-12-27T10:00:00.000Z', type: 'task.started', data: {} }
    await expect(store.append('project-a', event, {}, 321)).resolves.toBe(true)
    await expect(store.getCheckpoint('project-a', 'offset-session')).resolves.toEqual({ lastSeq: 1, nextByteOffset: 321 })
    await expect(store.append('project-a', event, {}, 321)).resolves.toBe(false)
    await expect(store.append('project-a', event, {}, 322)).rejects.toThrow(/conflicting byte checkpoint/)
    await expect(store.append('project-a', { ...event, seq: 2 }, {}, -1)).rejects.toThrow(/invalid byte checkpoint/)
  })

  it('rejects invalid limits, cursors, session ids, and oversized summaries', async () => {
    const store = new SQLiteSessionIndexStore(join(temp(), 'state.sqlite'))
    await expect(store.page('project-a', { limit: 51 })).rejects.toThrow(/limit/)
    await expect(store.page('project-a', { cursor: 'not a cursor' })).rejects.toThrow(/cursor/)
    await expect(store.get('project-a', '../outside')).rejects.toThrow(/Invalid session id/)
    await expect(store.append('project-a', {
      sessionId: 'session-a', seq: 1, ts: '2026-12-27T10:00:00.000Z', type: 'tool.call', data: {},
    }, { huge: 'x'.repeat(3_000) })).rejects.toThrow(/2048 bytes/)
  })
})
