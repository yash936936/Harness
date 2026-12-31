import { describe, expect, it, vi } from 'vitest'
import { ApiClientError, createApiClient, isLocalHarnessOrigin, takeSecretFromLink, type TaskRecord } from '../app/web/api.js'

const task: TaskRecord = {
  id: 'a2e4b9f0-3a2c-4d5e-8f90-123456789abc',
  projectId: 'project-a',
  sessionId: 'session-a',
  status: 'queued',
  prompt: 'Inspect the project',
  createdAt: '2026-12-27T10:00:00.000Z',
  updatedAt: '2026-12-27T10:00:00.000Z',
  version: 1,
}

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
}

type TestFetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
function createTestApiClient(fetcher: TestFetcher) {
  return createApiClient(async (input, init) => {
    if (String(input) === '/api/v1/session') return json({ token: 'process-token' })
    return fetcher(input, init)
  }, undefined, () => 'startup-secret')
}

describe('typed task and approval API client', () => {
  it('attaches the in-memory process token to read API requests', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json({ status: 'ok', apiVersion: 1 }))
    const api = createTestApiClient(fetcher)
    await expect(api.getHealth()).resolves.toBeDefined()
    expect(fetcher.mock.calls).toHaveLength(1)
    expect(fetcher.mock.calls[0]?.[1]?.headers).toMatchObject({ 'X-Harness-Session': 'process-token' })
  })

  it('parses human evaluation readiness without enabling scoring', async () => {
    const readiness = {
      status: 'blocked-human', totalLabels: 3, goodLabels: 3, badLabels: 0, genuineSessions: 2,
      minimumLabels: 10, hasBothClasses: false, allSessionsPresent: false, labelsSha256: 'b'.repeat(64), labelsReturned: 1, labelsTruncated: true,
      scoringEnabled: false, reason: 'Both classes and 10 sessions are required.',
      labels: [{ sessionId: '5c7368ae-f9aa-4d22-b710-57b9c12104e5', label: 'good', genuineSessionPresent: true, eventCount: 20, indexed: false }],
    }
    const api = createTestApiClient(async () => json({ data: readiness }))
    await expect(api.getEvaluationReadiness()).resolves.toMatchObject({ totalLabels: 3, badLabels: 0, scoringEnabled: false })
    const unsafe = createTestApiClient(async () => json({ data: { ...readiness, scoringEnabled: true } }))
    await expect(unsafe.getEvaluationReadiness()).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('passes supported episodic memory filters as bounded query parameters', async () => {
    const fetcher = vi.fn(async (_input: RequestInfo | URL) => json({ data: { items: [], nextCursor: 'next_page' } }))
    const api = createTestApiClient(fetcher)
    await expect(api.getMemoryEpisodes({
      limit: 25, order: 'asc', sessionId: 'session-a', agentId: 'agent-a', task: 'inspect project',
      outcome: 'done', from: '2026-12-01T00:00:00.000Z', to: '2026-12-27T00:00:00.000Z',
    })).resolves.toMatchObject({ items: [], nextCursor: 'next_page' })
    const requested = String(fetcher.mock.calls[0]?.[0])
    const url = new URL(requested, 'http://localhost')
    expect(url.pathname).toBe('/api/v1/memory/episodes')
    expect(url.searchParams.get('sessionId')).toBe('session-a')
    expect(url.searchParams.get('agentId')).toBe('agent-a')
    expect(url.searchParams.get('task')).toBe('inspect project')
    expect(url.searchParams.get('outcome')).toBe('done')
    expect(url.searchParams.get('from')).toBe('2026-12-01T00:00:00.000Z')
    expect(url.searchParams.get('to')).toBe('2026-12-27T00:00:00.000Z')
  })

  it('parses workspace lifecycle state and bounded snapshot summaries', async () => {
    const workspace = {
      workspaceId: 'workspace-a', projectId: 'project-a', taskId: 'task-a', sessionId: 'session-a',
      provider: 'vercel', ownerId: 'owner-a', state: 'ready', leaseId: 'lease-a', fencingToken: 3,
      createdAt: '2026-12-27T10:00:00.000Z', expiresAt: '2026-12-27T11:00:00.000Z',
    }
    const snapshot = {
      snapshotId: 'snapshot-a', createdAt: '2026-12-27T10:30:00.000Z', totalBytes: 1024,
      manifestSha256: 'a'.repeat(64), entryCount: 4, fileCount: 2,
    }
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input)
      if (path === '/api/v1/workspaces') return json({ data: { items: [workspace] } })
      if (path.startsWith('/api/v1/workspaces/detail')) return json({ data: { session: workspace } })
      return json({ data: { workspaceId: 'workspace-a', items: [snapshot] } })
    })
    const api = createTestApiClient(fetcher)
    await expect(api.getWorkspaces()).resolves.toMatchObject([{ workspaceId: 'workspace-a', state: 'ready' }])
    await expect(api.getWorkspace('workspace-a')).resolves.toMatchObject({ leaseId: 'lease-a', fencingToken: 3 })
    await expect(api.getWorkspaceSnapshots('workspace-a')).resolves.toMatchObject([{ snapshotId: 'snapshot-a', fileCount: 2 }])
  })

  it('parses current project metadata and bounded retrieval results', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const path = String(input)
      if (path === '/api/v1/projects/current') return json({ data: { projectId: 'project-a', name: 'Harness', profile: 'coding', retrieval: true } })
      if (path.startsWith('/api/v1/projects/files')) return json({ data: { path: 'src', content: '2 files:\nsrc/a.ts', truncated: false, bounded: true } })
      return json({ data: { query: 'SQLite', path: 'src', k: 8, content: 'match', truncated: false, bounded: true } })
    })
    const api = createTestApiClient(fetcher)
    await expect(api.getCurrentProject()).resolves.toMatchObject({ projectId: 'project-a', retrieval: true })
    await expect(api.listProjectFiles('src')).resolves.toMatchObject({ path: 'src', bounded: true })
    await expect(api.searchProject('SQLite', 'src', 8)).resolves.toMatchObject({ query: 'SQLite', path: 'src', k: 8 })
    const malformed = createTestApiClient(async () => json({ data: { path: '.', content: 'unbounded', bounded: false } }))
    await expect(malformed.listProjectFiles()).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('parses indexed session pages, event ranges, and fork responses', async () => {
    const session = { sessionId: 'session-a', createdAt: '2026-12-27T10:00:00.000Z', updatedAt: '2026-12-27T10:01:00.000Z', lastSeq: 2, eventCount: 2, lastEventType: 'tool.call' }
    const event = { seq: 1, ts: '2026-12-27T10:00:00.000Z', type: 'task.started', actor: 'ui-task', summary: { taskId: 'task-a' } }
    const forked = { ...session, sessionId: 'fork-session', lastSeq: 1, eventCount: 1, lastEventType: 'session.fork' }
    const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const path = String(input)
      if (path === '/api/v1/sessions') return json({ data: { items: [session], nextCursor: 'next_session' } })
      if (path.startsWith('/api/v1/sessions/detail')) return json({ data: { session } })
      if (path.startsWith('/api/v1/sessions/events')) return json({ data: { items: [event], nextAfterSeq: 1, truncatedBeforeSeq: 999 } })
      if (path === '/api/v1/session') return json({ token: 'process-token' })
      return json({ data: { sessionId: 'fork-session', forkedFrom: 'session-a', atSeq: 1, session: forked } })
    })
    const api = createTestApiClient(fetcher)
    await expect(api.getSessions()).resolves.toMatchObject({ items: [{ sessionId: 'session-a', eventCount: 2 }], nextCursor: 'next_session' })
    await expect(api.getSession('session-a')).resolves.toMatchObject({ sessionId: 'session-a' })
    await expect(api.getSessionEvents('session-a')).resolves.toMatchObject({ items: [{ seq: 1, type: 'task.started' }], nextAfterSeq: 1, truncatedBeforeSeq: 999 })
    await expect(api.resumeSession('session-a')).resolves.toMatchObject({ sessionId: 'fork-session', forkedFrom: 'session-a' })
    await expect(api.forkSession('session-a', 1)).resolves.toMatchObject({ sessionId: 'fork-session', atSeq: 1 })
  })

  it('parses task text clipped to the transport ceiling with explicit truncation flags', async () => {
    const clipped = { ...task, prompt: 'p'.repeat(4_096), promptTruncated: true, result: 'r'.repeat(4_096), resultTruncated: true, errorTruncated: false }
    const api = createTestApiClient(async () => json({ data: { task: clipped } }))
    await expect(api.getTask(task.id)).resolves.toMatchObject({
      promptTruncated: true, resultTruncated: true, errorTruncated: false,
    })
  })

  it('parses bounded task pages and task details', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      if (String(input).startsWith('/api/v1/tasks/detail')) return json({ data: { task } })
      return json({ data: { items: [task], nextCursor: 'next_cursor' } })
    })
    const api = createTestApiClient(fetcher)
    await expect(api.getTasks({ limit: 25 })).resolves.toMatchObject({ items: [{ id: task.id, status: 'queued' }], nextCursor: 'next_cursor' })
    await expect(api.getTask(task.id)).resolves.toMatchObject({ id: task.id, prompt: task.prompt })
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('limit=25')
    expect(String(fetcher.mock.calls[1]?.[0])).toContain(encodeURIComponent(task.id))
  })

  it('parses bounded task timeline events and sequence cursors', async () => {
    const event = { seq: 1, ts: '2026-12-27T10:00:00.000Z', type: 'tool.call', actor: 'agent', summary: { name: 'write_file', ok: true } }
    const api = createTestApiClient(async () => json({ data: { items: [event], nextAfterSeq: 1 } }))
    await expect(api.getTaskEvents(task.id, { limit: 25 })).resolves.toMatchObject({
      items: [{ seq: 1, type: 'tool.call', summary: { name: 'write_file', ok: true } }],
      nextAfterSeq: 1,
    })
    const malformed = createTestApiClient(async () => json({ data: { items: [{ ...event, summary: { input: { secret: 'not-allowed' } } }] } }))
    await expect(malformed.getTaskEvents(task.id)).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('parses pending approval pages without trusting malformed records', async () => {
    const approval = {
      id: 'ap-2e4b9f03-a2c4-4d5e-8f90-123456789abc',
      sessionId: 'session-a',
      tool: 'write_file',
      actionClass: 'real-fs-write',
      reason: 'low confidence',
      inputBytes: 18,
      requestedAt: '2026-12-27T10:00:00.000Z',
      status: 'pending',
      expiresAt: '2026-12-27T10:02:00.000Z',
      version: 1,
    }
    const api = createTestApiClient(async () => json({ data: { items: [approval], pendingCount: 1 } }))
    await expect(api.getApprovals()).resolves.toMatchObject({ items: [{ id: approval.id, status: 'pending', version: 1 }] })
    const malformed = createTestApiClient(async () => json({ data: { items: [{ ...approval, version: 0 }], pendingCount: 1 } }))
    await expect(malformed.getApprovals()).rejects.toMatchObject({ kind: 'invalid-response' })
    const malformedCount = createTestApiClient(async () => json({ data: { items: [approval], pendingCount: '1' } }))
    await expect(malformedCount.getApprovals()).rejects.toMatchObject({ kind: 'invalid-response' })
    const missingCount = createTestApiClient(async () => json({ data: { items: [approval] } }))
    await expect(missingCount.getApprovals()).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('rejects approval inbox pages above the bounded item limit', async () => {
    const approval = {
      id: 'ap-2e4b9f03-a2c4-4d5e-8f90-123456789abc',
      sessionId: 'session-a', tool: 'write_file', actionClass: 'real-fs-write',
      reason: 'low confidence', inputBytes: 18, requestedAt: '2026-12-27T10:00:00.000Z',
      status: 'pending', expiresAt: '2026-12-27T10:02:00.000Z', version: 1,
    }
    const oversized = Array.from({ length: 51 }, (_, index) => ({
      ...approval,
      id: `ap-${String(index).padStart(8, '0')}-0000-4000-8000-000000000000`,
    }))
    const api = createTestApiClient(async () => json({ data: { items: oversized, pendingCount: 51 } }))
    await expect(api.getApprovals()).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('parses bounded approval snapshot content pages and rejects invalid cursors', async () => {
    const id = 'ap-2e4b9f03-a2c4-4d5e-8f90-123456789abc'
    const fetcher = vi.fn(async (_input: RequestInfo | URL) => json({ data: {
      id, offsetBytes: 0, totalBytes: 5, sha256: 'a'.repeat(64), chunks: ['hello'],
    } }))
    const api = createTestApiClient(fetcher)
    await expect(api.getApprovalContent(id)).resolves.toMatchObject({ id, offsetBytes: 0, totalBytes: 5, chunks: ['hello'] })
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('/api/v1/approvals/content?')
    const malformed = createTestApiClient(async () => json({ data: {
      id, offsetBytes: 0, totalBytes: 5, sha256: 'a'.repeat(64), chunks: ['hello'], nextOffsetBytes: 4,
    } }))
    await expect(malformed.getApprovalContent(id)).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('loads bounded task diff pages with integrity metadata', async () => {
    const diffTaskId = task.id
    const fetcher = vi.fn(async (_input: RequestInfo | URL) => json({ data: {
      taskId: diffTaskId, seq: 7, offsetBytes: 0, totalBytes: 8, sha256: 'c'.repeat(64),
      chunks: ['diff'], nextOffsetBytes: 4,
    } }))
    const api = createTestApiClient(fetcher)
    await expect(api.getTaskDiff(diffTaskId, 7)).resolves.toMatchObject({ taskId: diffTaskId, seq: 7, content: 'diff', nextOffsetBytes: 4 })
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('/api/v1/tasks/diff?')
    const malformed = createTestApiClient(async () => json({ data: {
      taskId: diffTaskId, seq: 7, offsetBytes: 0, totalBytes: 8, sha256: 'c'.repeat(64),
      chunks: ['diff'], nextOffsetBytes: 3,
    } }))
    await expect(malformed.getTaskDiff(diffTaskId, 7)).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('parses terminal approval decision history with actor and timestamp', async () => {
    const item = {
      id: 'ap-2e4b9f03-a2c4-4d5e-8f90-123456789abc',
      sessionId: 'session-a',
      tool: 'write_file',
      actionClass: 'real-fs-write',
      reason: 'low confidence',
      requestedAt: '2026-12-27T10:00:00.000Z',
      status: 'approved',
      expiresAt: '2026-12-27T10:02:00.000Z',
      version: 2,
      decision: { approve: true, by: 'local-user', note: 'reviewed', decidedAt: '2026-12-27T10:01:00.000Z' },
    }
    const api = createTestApiClient(async () => json({ data: { items: [item] } }))
    await expect(api.getApprovalHistory()).resolves.toMatchObject({ items: [{ status: 'approved', decision: { by: 'local-user', approve: true } }] })
    const malformed = createTestApiClient(async () => json({ data: { items: [{ ...item, status: 'pending' }] } }))
    await expect(malformed.getApprovalHistory()).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('keeps mutation idempotency and actor identity in the server contract', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      if (String(input) === '/api/v1/session') return json({ token: 'process-token' })
      if (String(input) === '/api/v1/tasks/create') return json({ data: { task, created: true } })
      if (String(input) === '/api/v1/approvals/resolve') return json({ data: { resolved: true } })
      return json({ data: { task } })
    })
    const api = createApiClient(fetcher, undefined, () => 'startup-secret')
    await expect(api.createTask({ prompt: 'Inspect', idempotencyKey: 'request-1' })).resolves.toMatchObject({ created: true, task: { id: task.id } })
    await expect(api.resolveApproval({ id: 'ap-2e4b9f03-a2c4-4d5e-8f90-123456789abc', expectedVersion: 1, approve: true })).resolves.toBeUndefined()
    const mutation = fetcher.mock.calls.find(([input]) => String(input) === '/api/v1/approvals/resolve')
    expect(mutation).toBeTruthy()
    expect(JSON.parse(String(mutation?.[1]?.body))).toMatchObject({ approve: true, expectedVersion: 1 })
    expect(mutation?.[1]?.headers).toMatchObject({ 'X-Harness-Session': 'process-token' })
    expect(fetcher.mock.calls.filter(([input]) => String(input) === '/api/v1/session')).toHaveLength(1)
  })

  it('parses chunked task diff pages and rejects incomplete cursors', async () => {
    const diff = 'x'.repeat(5_000)
    const fetcher = vi.fn(async (_input: RequestInfo | URL) => json({ data: {
      taskId: task.id, seq: 7, offsetBytes: 0, totalBytes: 5_000, sha256: 'a'.repeat(64),
      chunks: ['x'.repeat(3_000), 'x'.repeat(2_000)],
    } }))
    const api = createTestApiClient(fetcher)
    await expect(api.getTaskDiff(task.id, 7)).resolves.toMatchObject({ taskId: task.id, seq: 7, content: diff, totalBytes: 5_000 })
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('/api/v1/tasks/diff?')
    const malformed = createTestApiClient(async () => json({ data: {
      taskId: task.id, seq: 7, offsetBytes: 0, totalBytes: 5_000, sha256: 'a'.repeat(64),
      chunks: ['x'.repeat(3_000), 'x'.repeat(2_000)], nextOffsetBytes: 4_999,
    } }))
    await expect(malformed.getTaskDiff(task.id, 7)).rejects.toMatchObject({ kind: 'invalid-response' })
  })

  it('rejects malformed task pages and oversized records', async () => {
    const malformed = createTestApiClient(async () => json({ data: { items: [{ ...task, status: 'running-away' }] } }))
    await expect(malformed.getTasks()).rejects.toBeInstanceOf(ApiClientError)
    const oversized = createTestApiClient(async () => json({ data: { items: Array.from({ length: 51 }, () => task) } }))
    await expect(oversized.getTasks()).rejects.toMatchObject({ kind: 'invalid-response' })
  })
})

describe('one-time sign-in link', () => {
  it('recognizes only loopback origins for local terminal authentication', () => {
    expect(isLocalHarnessOrigin('127.0.0.1')).toBe(true)
    expect(isLocalHarnessOrigin('localhost')).toBe(true)
    expect(isLocalHarnessOrigin('harness-mu-ashen.vercel.app')).toBe(false)
    expect(isLocalHarnessOrigin('example.com')).toBe(false)
  })

  it('returns the key and strips it from the address bar', () => {
    const replaceState = vi.fn()
    const key = 'a'.repeat(43)
    expect(takeSecretFromLink({ hash: '#key=' + key, pathname: '/tasks', search: '' }, { replaceState })).toBe(key)
    expect(replaceState).toHaveBeenCalledWith(null, '', '/tasks')
  })

  it('ignores any other fragment', () => {
    const replaceState = vi.fn()
    expect(takeSecretFromLink({ hash: '#key=short', pathname: '/', search: '' }, { replaceState })).toBeNull()
    expect(replaceState).not.toHaveBeenCalled()
  })
})
