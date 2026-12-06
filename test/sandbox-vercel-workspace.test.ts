import { mkdtemp, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SQLiteLeaseStore, SQLiteWorkspaceSnapshotStore, SQLiteWorkspaceStore, WorkspaceRuntime } from '../src/bundles/app-core/index.js'
import type { WorkspaceTransferLimits } from '../src/architecture/contracts.js'
import {
  VercelWorkspaceSessionProvider,
  type VercelWorkspaceClient,
  type VercelWorkspaceCommand,
  type VercelWorkspaceSandbox,
  type VercelWorkspaceUser,
  enumerateWorkspaceTree,
  createWorkspaceSnapshotManifestFromTree,
  type VercelWorkspaceFileSystem,
} from '../src/bundles/sandbox-vercel/index.js'

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 })

const nul = String.fromCharCode(0)
const findRecord = (kind: string, size: string, mode: string, nlink: string, path: string) =>
  [kind, size, mode, nlink, path, ''].join(nul)

const dirs: string[] = []
afterEach(async () => {
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true })
})

function fakeClient(options: { createUserFails?: boolean; homeDir?: string; asUserHomeDir?: string; realpath?: (path: string) => string; directoryEntries?: readonly { readonly name: string }[]; entryNlink?: number; stdout?: string; stderr?: string; readOutput?: string; findOutput?: string; stdoutOutputs?: string[]; hashOutputs?: string[]; waitMs?: number; killFails?: boolean; hashOutput?: string; deleteSnapshotReaderFails?: boolean; listFails?: boolean; stagingCleanupFails?: boolean; deleteWorkspaceOperationName?: string; wrongScopeOnRestore?: boolean } = {}) {
  const calls: unknown[] = []
  let snapshotCount = 0
  let stdoutIndex = 0
  let hashIndex = 0
  const sandboxes = new Map<string, VercelWorkspaceSandbox>()
  const deleted = new Set<string>()
  const user: VercelWorkspaceUser = {
    homeDir: options.homeDir ?? '/home/harness',
    async mkDir(path) { calls.push(['mkdir', path]) },
    async runCommand(request) {
      calls.push(['run', request])
      const command: VercelWorkspaceCommand = {
        async *logs() {
          const hashing = request.args[1]?.includes('workspace-hash-failed') === true
          const reading = request.args[1]?.includes('workspace-read-failed') === true
          const output = reading ? options.readOutput ?? 'YWJj' : hashing
            ? options.hashOutputs?.[hashIndex++] ?? options.hashOutput ?? 'a'.repeat(64) + '\n'
            : request.cmd === 'find' ? options.findOutput ?? options.stdoutOutputs?.[stdoutIndex++] ?? ''
            : options.stdout ?? 'ok'
          yield { stream: 'stdout', data: output }
          yield { stream: 'stderr', data: options.stderr ?? 'warn' }
        },
        async writeStdin(data) { calls.push(['stdin', data.byteLength]) },
        async closeStdin() { calls.push(['stdin-close']) },
        async wait() {
          if (options.waitMs) await new Promise((resolve) => setTimeout(resolve, options.waitMs))
          return { exitCode: options.stagingCleanupFails && request.args[1]?.includes('workspace-staging-cleanup-failed') ? 1 : 0 }
        },
        async kill(signal) {
          calls.push(['kill', signal])
          if (options.killFails) throw new Error('kill refused')
        },
      }
      return command
    },
  }
  const client: VercelWorkspaceClient = {
    async create(request) {
      calls.push(['create', request])
      let tags = options.wrongScopeOnRestore && request.source
        ? { ...request.tags, harness_scope: 'wrong-scope' }
        : request.tags
      const created: VercelWorkspaceSandbox = {
        name: request.name,
        get tags() { return tags },
        async createUser(name) {
          calls.push(['createUser', name])
          if (options.createUserFails) throw new Error('user creation failed')
          return user
        },
        asUser(name) {
          calls.push(['asUser', name])
          return options.asUserHomeDir ? { ...user, homeDir: options.asUserHomeDir } : user
        },
        async update(value) { calls.push(['update', value]); if (value.tags) tags = value.tags },
        async snapshot(value) { calls.push(['snapshot', value]); snapshotCount += 1; return { snapshotId: `snap_workspace_test_${snapshotCount}`, status: 'created' } },
        async delete(value) {
          calls.push(['delete', value])
          calls.push(['delete-sandbox', request.name])
          if (options.deleteSnapshotReaderFails && request.name.startsWith('harness-snapshot-reader-')) {
            throw new Error('snapshot reader delete failed')
          }
          if (options.deleteWorkspaceOperationName === request.name) {
            throw new Error('workspace operation delete failed')
          }
          deleted.add(request.name)
        },
        fs: {
          async realpath(path) { return options.realpath ? options.realpath(path) : path },
          async readdir(path, request) { calls.push(['readdir', path, request]); return options.directoryEntries ?? [] },
          async lstat(path) {
            calls.push(['lstat', path])
            if (options.directoryEntries?.length) return {
              size: 1,
              mode: 0o100644,
              nlink: options.entryNlink ?? 1,
              isFile: () => true,
              isDirectory: () => false,
              isSymbolicLink: () => false,
            }
            throw new Error('unexpected lstat for empty workspace')
          },
        },
      }
      sandboxes.set(request.name, created)
      return created
    },
    async list(request) {
      calls.push(['list', request])
      if (options.listFails) throw new Error('provider resource listing failed')
      return (async function* () {
        for (const [name, sandbox] of sandboxes) {
          if (!deleted.has(name) && sandbox.tags?.harness_provider === request.tags.harness_provider) yield sandbox
        }
      })()
    },
  }
  return { client, calls, sandboxes, deleted, options }
}

async function setup(
  options: Parameters<typeof fakeClient>[0] = {},
  egress: { status(): Promise<{ projectId: string; consented: boolean }>; assertAllowedHost(host: string): void; redact(text: string): string } = {
    async status() { return { projectId: 'project-1', consented: true } },
    assertAllowedHost(host) { if (host !== 'vercel.com') throw new Error('host not allowlisted') },
    redact(text) { return text },
  },
  providerOptions: { snapshotExpirationMs?: number } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'vercel-workspace-'))
  dirs.push(dir)
  const databasePath = join(dir, 'workspace.sqlite')
  const clock = { value: Date.parse('2026-11-21T00:00:00.000Z') }
  const now = () => clock.value
  const leases = new SQLiteLeaseStore(databasePath, { now, maxLeaseTtlMs: 300_000 })
  const sessions = new SQLiteWorkspaceStore(databasePath, { now })
  const snapshots = new SQLiteWorkspaceSnapshotStore(databasePath, { now })
  const fake = fakeClient(options)
  const provider = new VercelWorkspaceSessionProvider({
    client: fake.client,
    egress,
    sessions,
    snapshots,
    checkpoints: snapshots,
    leases,
    ownerId: 'owner-1',
    now,
    ...providerOptions,
  })
  const runtime = new WorkspaceRuntime({
    projectId: 'project-1',
    ownerId: 'owner-1',
    provider,
    sessions,
    leases,
    now,
    maxSessionTtlMs: 300_000,
    maxCommandTimeoutMs: 10_000,
    maxOutputBytes: 1_024,
    maxCapabilityTtlMs: 60_000,
  })
  return { fake, provider, runtime, sessions, snapshots, leases, clock, egress }
}


function treeStat(kind: 'file' | 'directory' | 'symlink' | 'special', nlink = 1) {
  return {
    size: 1,
    mode: kind === 'directory' ? 0o040755 : kind === 'symlink' ? 0o120777 : kind === 'special' ? 0o020600 : 0o100644,
    nlink,
    isFile: () => kind === 'file',
    isDirectory: () => kind === 'directory',
    isSymbolicLink: () => kind === 'symlink',
  }
}

function treeFs(
  names: readonly { readonly name: string }[],
  kind: 'file' | 'directory' | 'symlink' | 'special' = 'file',
  nlink = 1,
  resolvePath: (path: string) => string = (path) => path,
): VercelWorkspaceFileSystem {
  return {
    async readdir() { return names },
    async lstat() { return treeStat(kind, nlink) },
    async realpath(path) { return resolvePath(path) },
  }
}

const TREE_LIMITS: WorkspaceTransferLimits = {
  maxFiles: 10,
  maxEntries: 20,
  maxFileBytes: 1_024,
  maxTotalBytes: 4_096,
  chunkBytes: 256,
}

describe('Vercel workspace tree enumeration security', () => {
  it('refuses snapshot creation while a workspace command is running', async () => {
    const { fake, provider, runtime, sessions } = await setup()
    const session = await runtime.open({
      taskId: 'task-snapshot-running-rejected',
      sessionId: 'session-snapshot-running-rejected',
      idempotencyKey: 'open-snapshot-running-rejected',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    await sessions.transitionSession({
      workspaceId: session.workspaceId,
      ownerId: session.ownerId,
      leaseId: session.leaseId!,
      fencingToken: session.fencingToken!,
      expectedState: 'ready',
      nextState: 'running',
    })
    const snapshotsBefore = fake.calls.filter((call) => Array.isArray(call) && call[0] === 'snapshot').length
    await expect(provider.createSnapshot({
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability,
      fencingToken: session.fencingToken!,
      limits: TREE_LIMITS,
    })).rejects.toThrow(/invalid state/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'run')).toBe(false)
    expect(fake.calls.filter((call) => Array.isArray(call) && call[0] === 'snapshot')).toHaveLength(snapshotsBefore)
    await runtime.close(session.workspaceId, 'test cleanup')
  })

  it('requires collect capability before remote snapshot enumeration', async () => {
    const { fake, provider, runtime } = await setup()
    const session = await runtime.open({
      taskId: 'task-snapshot-no-collect',
      sessionId: 'session-snapshot-no-collect',
      idempotencyKey: 'open-snapshot-no-collect',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['list'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    await expect(provider.createSnapshot({
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability,
      fencingToken: session.fencingToken!,
      limits: TREE_LIMITS,
    })).rejects.toThrow(/snapshot capability or workspace scope is invalid/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'run')).toBe(false)
    await runtime.close(session.workspaceId, 'test cleanup')
  })

  it('creates a fenced snapshot manifest with a guest-computed file digest', async () => {
    const digest = 'b'.repeat(64)
    const { fake, provider, runtime, sessions, snapshots } = await setup({
      findOutput: findRecord('d', '0', '755', '2', 'src') + findRecord('f', '3', '644', '1', 'src/a.txt'),
      hashOutput: digest + '\n',
    })
    const session = await runtime.open({
      taskId: 'task-create-snapshot',
      sessionId: 'session-create-snapshot',
      idempotencyKey: 'open-create-snapshot',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const manifest = await provider.createSnapshot({
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability,
      fencingToken: session.fencingToken!,
      limits: TREE_LIMITS,
    })
    expect(manifest.snapshotId).toBe('snap_workspace_test_2')
    expect(await snapshots.get(session.workspaceId, manifest.snapshotId)).toEqual(manifest)
    expect((await sessions.getSession(session.workspaceId))?.state).toBe('ready')
    expect(manifest.entries).toEqual([
      { path: 'src', kind: 'directory', sizeBytes: 0, mode: 0o755 },
      { path: 'src/a.txt', kind: 'file', sizeBytes: 3, sha256: digest, mode: 0o644 },
    ])
    expect(manifest.totalBytes).toBe(3)
    expect(manifest.manifestSha256).toMatch(/^[a-f0-9]{64}$/)
    const hashCommand = fake.calls.find((call) =>
      Array.isArray(call) && call[0] === 'run' &&
      (call[1] as { args?: string[] }).args?.[1]?.includes('workspace-hash-failed'))
    expect(hashCommand).toBeDefined()
    expect(fake.calls.filter((call) => Array.isArray(call) && call[0] === 'snapshot')).toHaveLength(2)
    await runtime.close(session.workspaceId, 'test cleanup')
  })


  it('uploads only manifest-matching bytes and advances the checkpoint after snapshot verification', async () => {
    const bytes = Buffer.from('abc')
    const digest = createHash('sha256').update(bytes).digest('hex')
    const { fake, provider, runtime, snapshots, clock } = await setup({
      findOutput: findRecord('f', '3', '644', '1', 'a.txt'),
      hashOutput: digest + '\n',
    })
    const session = await runtime.open({
      taskId: 'task-upload-snapshot',
      sessionId: 'session-upload-snapshot',
      idempotencyKey: 'open-upload-snapshot',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['write', 'list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const manifest = await createWorkspaceSnapshotManifestFromTree({
      snapshotId: 'snap_upload_input',
      projectId: session.projectId,
      taskId: session.taskId,
      createdAt: new Date(clock.value).toISOString(),
      tree: {
        entries: [{ path: 'a.txt', kind: 'file', sizeBytes: bytes.length, mode: 0o644 }],
        fileCount: 1,
        totalBytes: bytes.length,
      },
      limits: TREE_LIMITS,
      async hashFile() { return digest },
    })
    const files = {
      async *[Symbol.asyncIterator]() {
        yield {
          path: 'a.txt',
          sizeBytes: bytes.length,
          sha256: digest,
          chunks: {
            async *[Symbol.asyncIterator]() {
              yield { offset: 0, bytes }
            },
          },
        }
      },
    }
    await provider.uploadSnapshot({
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability,
      fencingToken: session.fencingToken!,
      manifest,
      files,
      limits: TREE_LIMITS,
    })
    const checkpoint = await snapshots.getCheckpoint(session.workspaceId)
    expect(checkpoint).toMatchObject({ generation: 2, snapshotId: 'snap_workspace_test_2' })
    expect(await snapshots.get(session.workspaceId, 'snap_workspace_test_2')).toMatchObject({
      totalBytes: 3,
      entries: [{ path: 'a.txt', kind: 'file', sizeBytes: 3, sha256: digest, mode: 0o644 }],
    })
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'stdin')).toBe(true)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'stdin-close')).toBe(true)
    const cleanupIndex = fake.calls.findIndex((call) => Array.isArray(call) && call[0] === 'run' &&
      (call[1] as { args?: string[] }).args?.[1]?.includes('workspace-staging-cleanup-failed'))
    const snapshotIndexes = fake.calls.map((call, index) => ({ call, index }))
      .filter(({ call }) => Array.isArray(call) && call[0] === 'snapshot').map(({ index }) => index)
    expect(cleanupIndex).toBeGreaterThan(-1)
    expect(snapshotIndexes.at(-1)).toBeGreaterThan(cleanupIndex)
    await runtime.close(session.workspaceId, 'test upload cleanup')
  })


  it('does not publish an upload checkpoint when staging cleanup is unconfirmed', async () => {
    const bytes = Buffer.from('abc')
    const digest = createHash('sha256').update(bytes).digest('hex')
    const { fake, provider, runtime, sessions, snapshots, clock } = await setup({
      findOutput: findRecord('f', '3', '644', '1', 'a.txt'),
      hashOutput: digest + '\n',
      stagingCleanupFails: true,
    })
    const session = await runtime.open({
      taskId: 'task-upload-cleanup-failure',
      sessionId: 'session-upload-cleanup-failure',
      idempotencyKey: 'open-upload-cleanup-failure',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['write', 'list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const manifest = await createWorkspaceSnapshotManifestFromTree({
      snapshotId: 'snap_upload_cleanup_input',
      projectId: session.projectId,
      taskId: session.taskId,
      createdAt: new Date(clock.value).toISOString(),
      tree: { entries: [{ path: 'a.txt', kind: 'file', sizeBytes: 3, mode: 0o644 }], fileCount: 1, totalBytes: 3 },
      limits: TREE_LIMITS,
      async hashFile() { return digest },
    })
    const files = {
      async *[Symbol.asyncIterator]() {
        yield { path: 'a.txt', sizeBytes: 3, sha256: digest, chunks: {
          async *[Symbol.asyncIterator]() { yield { offset: 0, bytes } },
        } }
      },
    }
    await expect(provider.uploadSnapshot({
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability,
      fencingToken: session.fencingToken!,
      manifest,
      files,
      limits: TREE_LIMITS,
    })).rejects.toThrow(/staging cleanup command failed/)
    expect(await snapshots.getCheckpoint(session.workspaceId)).toMatchObject({
      generation: 1,
      snapshotId: 'snap_workspace_test_1',
    })
    expect((await sessions.getSession(session.workspaceId))?.state).toBe('ready')
    const snapshotCount = fake.calls.filter((call) => Array.isArray(call) && call[0] === 'snapshot').length
    expect(snapshotCount).toBe(1)
    await runtime.close(session.workspaceId, 'upload cleanup failure test cleanup')
  })

  it('atomically applies a validated create change and advances the checkpoint once', async () => {
    const bytes = Buffer.from('new file')
    const digest = createHash('sha256').update(bytes).digest('hex')
    const { fake, provider, runtime, snapshots } = await setup({
      stdoutOutputs: ['', findRecord('f', String(bytes.length), '644', '1', 'new.txt')],
      hashOutput: digest + '\n',
    })
    const session = await runtime.open({
      taskId: 'task-atomic-apply',
      sessionId: 'session-atomic-apply',
      idempotencyKey: 'open-atomic-apply',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['write', 'list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const result = await provider.applyChanges({
      scope: {
        workspaceId: session.workspaceId,
        projectId: session.projectId,
        taskId: session.taskId,
        sessionId: session.sessionId,
        capability,
        fencingToken: session.fencingToken!,
      },
      snapshotId: 'snap_workspace_test_1',
      changes: [{
        path: 'new.txt',
        operation: 'create',
        resultSha256: digest,
        sizeBytes: bytes.length,
      }],
      files: {
        async *[Symbol.asyncIterator]() {
          yield {
            path: 'new.txt',
            sizeBytes: bytes.length,
            sha256: digest,
            chunks: {
              async *[Symbol.asyncIterator]() { yield { offset: 0, bytes } },
            },
          }
        },
      },
      limits: TREE_LIMITS,
    })
    expect(result).toEqual({ applied: true, appliedPaths: ['new.txt'] })
    expect(await snapshots.getCheckpoint(session.workspaceId)).toMatchObject({
      generation: 2,
      snapshotId: 'snap_workspace_test_2',
    })
    expect(await snapshots.get(session.workspaceId, 'snap_workspace_test_2')).toMatchObject({
      entries: [{ path: 'new.txt', kind: 'file', sizeBytes: bytes.length, sha256: digest, mode: 0o644 }],
    })
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'stdin')).toBe(true)
    const cleanupIndex = fake.calls.findIndex((call) => Array.isArray(call) && call[0] === 'run' &&
      (call[1] as { args?: string[] }).args?.[1]?.includes('workspace-staging-cleanup-failed'))
    const snapshotIndexes = fake.calls.map((call, index) => ({ call, index }))
      .filter(({ call }) => Array.isArray(call) && call[0] === 'snapshot').map(({ index }) => index)
    expect(cleanupIndex).toBeGreaterThan(-1)
    expect(snapshotIndexes.at(-1)).toBeGreaterThan(cleanupIndex)
    await runtime.close(session.workspaceId, 'atomic apply cleanup')
  })

  it('verifies required parent directories before publishing a nested file create', async () => {
    const bytes = Buffer.from('nested')
    const digest = createHash('sha256').update(bytes).digest('hex')
    const { provider, runtime, snapshots } = await setup({
      stdoutOutputs: [
        '',
        findRecord('d', '0', '755', '2', 'new-dir') +
          findRecord('f', String(bytes.length), '644', '1', 'new-dir/file.txt'),
      ],
      hashOutput: digest + '\n',
    })
    const session = await runtime.open({
      taskId: 'task-atomic-nested-create',
      sessionId: 'session-atomic-nested-create',
      idempotencyKey: 'open-atomic-nested-create',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['write', 'list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const result = await provider.applyChanges({
      scope: {
        workspaceId: session.workspaceId,
        projectId: session.projectId,
        taskId: session.taskId,
        sessionId: session.sessionId,
        capability,
        fencingToken: session.fencingToken!,
      },
      snapshotId: 'snap_workspace_test_1',
      changes: [{
        path: 'new-dir/file.txt',
        operation: 'create',
        resultSha256: digest,
        sizeBytes: bytes.length,
      }],
      files: {
        async *[Symbol.asyncIterator]() {
          yield {
            path: 'new-dir/file.txt',
            sizeBytes: bytes.length,
            sha256: digest,
            chunks: {
              async *[Symbol.asyncIterator]() { yield { offset: 0, bytes } },
            },
          }
        },
      },
      limits: TREE_LIMITS,
    })
    expect(result).toEqual({ applied: true, appliedPaths: ['new-dir/file.txt'] })
    await expect(snapshots.get(session.workspaceId, 'snap_workspace_test_2')).resolves.toMatchObject({
      entries: [
        { path: 'new-dir', kind: 'directory', mode: 0o755 },
        { path: 'new-dir/file.txt', kind: 'file', sizeBytes: bytes.length, sha256: digest },
      ],
    })
    await runtime.close(session.workspaceId, 'nested directory apply cleanup')
  })

  it('returns a conflict without remote mutation when a change base does not exist', async () => {
    const { fake, provider, runtime } = await setup()
    const session = await runtime.open({
      taskId: 'task-apply-conflict',
      sessionId: 'session-apply-conflict',
      idempotencyKey: 'open-apply-conflict',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['write', 'list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const result = await provider.applyChanges({
      scope: {
        workspaceId: session.workspaceId,
        projectId: session.projectId,
        taskId: session.taskId,
        sessionId: session.sessionId,
        capability,
        fencingToken: session.fencingToken!,
      },
      snapshotId: 'snap_workspace_test_1',
      changes: [{
        path: 'missing.txt',
        operation: 'modify',
        baseSha256: 'a'.repeat(64),
        resultSha256: 'b'.repeat(64),
        sizeBytes: 1,
      }],
      files: { async *[Symbol.asyncIterator]() {} },
      limits: TREE_LIMITS,
    })
    expect(result).toEqual({ applied: false, reason: 'conflict', paths: ['missing.txt'] })
    expect(fake.calls.filter((call) => Array.isArray(call) && call[0] === 'create')).toHaveLength(1)
    await runtime.close(session.workspaceId, 'apply conflict cleanup')
  })

  it('rejects empty-directory additions, removals, and directory-mode changes from incremental diffs', async () => {
    const digest = createHash('sha256').update('abc').digest('hex')
    const options = {
      findOutput: findRecord('d', '0', '755', '2', 'src') +
        findRecord('d', '0', '755', '2', 'src/empty') +
        findRecord('f', '3', '644', '1', 'src/a.txt'),
      hashOutput: digest + '\n',
    }
    const { provider, runtime } = await setup(options)
    const session = await runtime.open({
      taskId: 'task-directory-diff',
      sessionId: 'session-directory-diff',
      idempotencyKey: 'open-directory-diff',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const manifest = await provider.createSnapshot({
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability,
      fencingToken: session.fencingToken!,
      limits: TREE_LIMITS,
    })
    const input = {
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability,
      fencingToken: session.fencingToken!,
      snapshotId: manifest.snapshotId,
      limits: TREE_LIMITS,
    }
    options.findOutput = findRecord('d', '0', '755', '2', 'src') +
      findRecord('d', '0', '755', '2', 'src/empty') +
      findRecord('d', '0', '755', '2', 'src/new-empty') +
      findRecord('f', '3', '644', '1', 'src/a.txt')
    await expect(provider.collectChanges(input)).rejects.toThrow(/empty directory creation/)
    options.findOutput = findRecord('d', '0', '755', '2', 'src') +
      findRecord('f', '3', '644', '1', 'src/a.txt')
    await expect(provider.collectChanges(input)).rejects.toThrow(/directory removals/)
    options.findOutput = findRecord('d', '0', '700', '2', 'src') +
      findRecord('d', '0', '755', '2', 'src/empty') +
      findRecord('f', '3', '644', '1', 'src/a.txt')
    await expect(provider.collectChanges(input)).rejects.toThrow(/directory removals and mode changes/)
    options.findOutput = findRecord('d', '0', '755', '2', 'src') +
      findRecord('d', '0', '755', '2', 'src/empty') +
      findRecord('d', '0', '755', '2', 'src/new-dir') +
      findRecord('f', '3', '644', '1', 'src/a.txt') +
      findRecord('f', '3', '644', '1', 'src/new-dir/b.txt')
    await expect(provider.collectChanges(input)).resolves.toMatchObject({
      changes: [{ path: 'src/new-dir/b.txt', operation: 'create', sizeBytes: 3 }],
      totalBytes: 3,
    })
    await runtime.close(session.workspaceId, 'directory diff test cleanup')
  })

  it('collects sorted create and delete changes against a persisted snapshot manifest', async () => {
    const baseDigest = 'a'.repeat(64)
    const currentDigest = 'c'.repeat(64)
    const { provider, runtime } = await setup({
      stdoutOutputs: [
        findRecord('d', '0', '755', '2', 'src') + findRecord('f', '3', '644', '1', 'src/a.txt'),
        findRecord('d', '0', '755', '2', 'src') + findRecord('f', '4', '644', '1', 'src/b.txt'),
      ],
      hashOutputs: [baseDigest + '\n', currentDigest + '\n'],
    })
    const session = await runtime.open({
      taskId: 'task-collect-changes',
      sessionId: 'session-collect-changes',
      idempotencyKey: 'open-collect-changes',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const base = await provider.createSnapshot({
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability,
      fencingToken: session.fencingToken!,
      limits: TREE_LIMITS,
    })
    const changes = await provider.collectChanges({
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability,
      fencingToken: session.fencingToken!,
      snapshotId: base.snapshotId,
      limits: TREE_LIMITS,
    })
    expect(changes).toEqual({
      workspaceId: session.workspaceId,
      snapshotId: base.snapshotId,
      changes: [
        { path: 'src/a.txt', operation: 'delete', baseSha256: baseDigest, sizeBytes: 0 },
        { path: 'src/b.txt', operation: 'create', resultSha256: currentDigest, sizeBytes: 4 },
      ],
      totalBytes: 4,
    })
    await runtime.close(session.workspaceId, 'test cleanup')
  })

  it('streams a changed file only after rechecking its base diff and current digest', async () => {
    const baseDigest = 'a'.repeat(64)
    const currentDigest = createHash('sha256').update('abc').digest('hex')
    const { provider, runtime, sessions } = await setup({
      stdoutOutputs: [
        findRecord('d', '0', '755', '2', 'src') + findRecord('f', '3', '644', '1', 'src/a.txt'),
        findRecord('d', '0', '755', '2', 'src') + findRecord('f', '3', '644', '1', 'src/a.txt'),
        findRecord('d', '0', '755', '2', 'src') + findRecord('f', '3', '644', '1', 'src/a.txt'),
      ],
      hashOutputs: [baseDigest + '\n', currentDigest + '\n', currentDigest + '\n'],
      readOutput: 'YWJj',
    })
    const session = await runtime.open({
      taskId: 'task-read-change',
      sessionId: 'session-read-change',
      idempotencyKey: 'open-read-change',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const base = await provider.createSnapshot({
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability,
      fencingToken: session.fencingToken!,
      limits: TREE_LIMITS,
    })
    const file = await provider.readChangeFile({
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability,
      fencingToken: session.fencingToken!,
      snapshotId: base.snapshotId,
      path: 'src/a.txt',
      maxBytes: 3,
      chunkBytes: 3,
    })
    expect(file.sha256).toBe(currentDigest)
    const chunks = []
    for await (const chunk of file.chunks) chunks.push(Buffer.from(chunk.bytes))
    expect(Buffer.concat(chunks).toString('utf8')).toBe('abc')
    expect(chunks.map((chunk) => chunk.length)).toEqual([3])
    expect((await sessions.getSession(session.workspaceId))?.state).toBe('ready')
    await runtime.close(session.workspaceId, 'test cleanup')
  })

  it('reads a snapshot file from an isolated restored sandbox with bounded verified chunks', async () => {
    const digest = createHash('sha256').update('abc').digest('hex')
    const { fake, provider, runtime, sessions } = await setup({
      findOutput: findRecord('d', '0', '755', '2', 'src') + findRecord('f', '3', '644', '1', 'src/a.txt'),
      hashOutput: digest + '\n',
      readOutput: 'YWJj',
    })
    const session = await runtime.open({
      taskId: 'task-read-snapshot',
      sessionId: 'session-read-snapshot',
      idempotencyKey: 'open-read-snapshot',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const manifest = await provider.createSnapshot({
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability,
      fencingToken: session.fencingToken!,
      limits: TREE_LIMITS,
    })
    const readCapability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['read'],
      pathPrefixes: ['src'],
      ttlMs: 30_000,
    })
    const readInput = {
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability: readCapability,
      fencingToken: session.fencingToken!,
      snapshotId: manifest.snapshotId,
      path: 'src/a.txt',
      maxBytes: 3,
      chunkBytes: 3,
    }
    await expect(provider.readSnapshotFile({ ...readInput, maxBytes: 2 }))
      .rejects.toThrow(/exceeds the requested byte limit/)
    expect(fake.calls.filter((call) => Array.isArray(call) && call[0] === 'create' &&
      (call[1] as { source?: { snapshotId?: string } }).source?.snapshotId === manifest.snapshotId)).toHaveLength(0)
    await sessions.transitionSession({
      workspaceId: session.workspaceId,
      ownerId: session.ownerId,
      leaseId: session.leaseId!,
      fencingToken: session.fencingToken!,
      expectedState: 'ready',
      nextState: 'running',
    })
    const file = await provider.readSnapshotFile(readInput)
    const chunks = []
    for await (const chunk of file.chunks) chunks.push(Buffer.from(chunk.bytes))
    expect(Buffer.concat(chunks).toString('utf8')).toBe('abc')
    expect(chunks.map((chunk) => chunk.length)).toEqual([3])
    expect((await sessions.getSession(session.workspaceId))?.state).toBe('running')
    const restore = fake.calls.find((call) => Array.isArray(call) && call[0] === 'create' &&
      (call[1] as { source?: { snapshotId?: string } }).source?.snapshotId === manifest.snapshotId)
    expect(restore).toBeDefined()
    expect((restore as unknown[])[1]).toMatchObject({
      source: { type: 'snapshot', snapshotId: manifest.snapshotId },
      persistent: false,
      networkPolicy: 'deny-all',
    })
    expect(Object.keys(((restore as unknown[])[1] as { tags: Record<string, string> }).tags)).toHaveLength(5)
    const readerTags = ((restore as unknown[])[1] as { tags: Record<string, string> }).tags
    expect(readerTags.harness_scope).toMatch(/^[a-f0-9]{64}$/)
    expect(readerTags.harness_workspace_scope).toMatch(/^[a-f0-9]{64}$/)
    expect(readerTags.harness_owner_lease).toMatch(/^[a-f0-9]{64}$/)
    expect(readerTags.harness_owner).toBeUndefined()
    expect(readerTags.harness_lease).toBeUndefined()
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'delete' &&
      (call[1] as { deleteOrphanSnapshots?: boolean }).deleteOrphanSnapshots === false)).toBe(true)
    await sessions.transitionSession({
      workspaceId: session.workspaceId,
      ownerId: session.ownerId,
      leaseId: session.leaseId!,
      fencingToken: session.fencingToken!,
      expectedState: 'running',
      nextState: 'ready',
    })
    await runtime.close(session.workspaceId, 'test cleanup')
  })

  it('quarantines the matching workspace fence when snapshot-reader deletion fails', async () => {
    const digest = createHash('sha256').update('abc').digest('hex')
    const { fake, provider, runtime, sessions } = await setup({
      findOutput: findRecord('d', '0', '755', '2', 'src') + findRecord('f', '3', '644', '1', 'src/a.txt'),
      hashOutput: digest + '\n',
      readOutput: 'YWJj',
      deleteSnapshotReaderFails: true,
    })
    const session = await runtime.open({
      taskId: 'task-reader-cleanup-failure',
      sessionId: 'session-reader-cleanup-failure',
      idempotencyKey: 'open-reader-cleanup-failure',
      ttlMs: 120_000,
    })
    const collect = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const manifest = await provider.createSnapshot({
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability: collect,
      fencingToken: session.fencingToken!,
      limits: TREE_LIMITS,
    })
    const read = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['read'],
      pathPrefixes: ['src'],
      ttlMs: 30_000,
    })
    const file = await provider.readSnapshotFile({
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      capability: read,
      fencingToken: session.fencingToken!,
      snapshotId: manifest.snapshotId,
      path: 'src/a.txt',
      maxBytes: 3,
      chunkBytes: 3,
    })
    await expect((async () => {
      for await (const _chunk of file.chunks) { /* consume to trigger reader cleanup */ }
    })()).rejects.toThrow(/temporary snapshot reader cleanup was not confirmed/)
    expect((await sessions.getSession(session.workspaceId))?.state).toBe('unknown')
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'delete-sandbox' &&
      String(call[1]).startsWith('harness-snapshot-reader-'))).toBe(true)
    await runtime.close(session.workspaceId, 'test cleanup')
  })

  it('rejects a workspace root that resolves through a symlink before reading children', async () => {
    let readdirCalls = 0
    const fs: VercelWorkspaceFileSystem = {
      async readdir() { readdirCalls++; return [] },
      async lstat() { return treeStat('file') },
      async realpath(path) { return path === '/workspace' ? '/etc' : path },
    }
    await expect(enumerateWorkspaceTree(fs, '/workspace', TREE_LIMITS))
      .rejects.toThrow(/workspace root resolves outside its dedicated path/)
    expect(readdirCalls).toBe(0)
  })

  it('rejects symbolic links before resolving or traversing their targets', async () => {
    await expect(enumerateWorkspaceTree(treeFs([{ name: 'src.ts' }], 'symlink'), '/workspace', TREE_LIMITS))
      .rejects.toThrow(/symbolic links are not transferable/)
  })

  it('rejects an entry swapped to an in-root symlink after lstat', async () => {
    const fs = treeFs(
      [{ name: 'alias.txt' }],
      'file',
      1,
      (path) => path === '/workspace/alias.txt' ? '/workspace/target.txt' : path,
    )
    await expect(enumerateWorkspaceTree(fs, '/workspace', TREE_LIMITS))
      .rejects.toThrow(/symbolic links are not transferable/)
  })

  it('rejects special files instead of treating them as ordinary files', async () => {
    await expect(enumerateWorkspaceTree(treeFs([{ name: 'device' }], 'special'), '/workspace', TREE_LIMITS))
      .rejects.toThrow(/special filesystem entries are not transferable/)
  })

  it('rejects blocked secret paths before calling lstat', async () => {
    let lstatCalls = 0
    const fs: VercelWorkspaceFileSystem = {
      async readdir() { return [{ name: '.env' }] },
      async lstat() { lstatCalls++; return treeStat('file') },
      async realpath(path) { return path },
    }
    await expect(enumerateWorkspaceTree(fs, '/workspace', TREE_LIMITS))
      .rejects.toThrow(/blocked secret-bearing path/)
    expect(lstatCalls).toBe(0)
  })

  it('rejects case-colliding names before per-entry metadata calls', async () => {
    let lstatCalls = 0
    const fs: VercelWorkspaceFileSystem = {
      async readdir() { return [{ name: 'Source.ts' }, { name: 'source.ts' }] },
      async lstat() { lstatCalls++; return treeStat('file') },
      async realpath(path) { return path },
    }
    await expect(enumerateWorkspaceTree(fs, '/workspace', TREE_LIMITS))
      .rejects.toThrow(/duplicate or case-colliding names/)
    expect(lstatCalls).toBe(0)
  })

  it('rejects entries whose resolved path escapes the workspace root', async () => {
    const fs = treeFs([{ name: 'src.ts' }], 'file', 1, (path) => path.endsWith('/src.ts') ? '/etc/passwd' : path)
    await expect(enumerateWorkspaceTree(fs, '/workspace', TREE_LIMITS))
      .rejects.toThrow(/resolves outside the workspace/)
  })
})

describe('Vercel task-scoped workspace provider', () => {
  it('caps snapshot expiry and requires it to cover the workspace TTL', async () => {
    await expect(setup({}, undefined, { snapshotExpirationMs: 7 * 24 * 60 * 60 * 1_000 + 1 }))
      .rejects.toThrow(/snapshotExpirationMs must be from 1000 ms to 7 days/)

    const { fake, runtime } = await setup({}, undefined, { snapshotExpirationMs: 60_000 })
    await expect(runtime.open({
      taskId: 'task-snapshot-expiry',
      sessionId: 'session-snapshot-expiry',
      idempotencyKey: 'open-snapshot-expiry',
      ttlMs: 120_000,
    })).rejects.toThrow(/snapshot expiration must cover the requested workspace TTL/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'create')).toBe(false)
  })

  it('rejects an unexpected home directory returned when creating the isolated user', async () => {
    const { fake, runtime } = await setup({ homeDir: '/home/harness/../../etc' })
    await expect(runtime.open({
      taskId: 'task-home-create',
      sessionId: 'session-home-create',
      idempotencyKey: 'open-home-create',
      ttlMs: 120_000,
    })).rejects.toThrow(/unexpected isolated workspace user home/)
    expect(fake.calls).toContainEqual(['delete', { deleteOrphanSnapshots: false }])
  })

  it('revalidates the isolated user home when reattaching to a sandbox', async () => {
    const { runtime } = await setup({ asUserHomeDir: '/tmp/attacker-controlled' })
    const session = await runtime.open({
      taskId: 'task-home-resume',
      sessionId: 'session-home-resume',
      idempotencyKey: 'open-home-resume',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['execute', 'list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    await expect(runtime.execute(session.workspaceId, capability, {
      command: 'node',
      args: ['--version'],
      cwd: '.',
      timeoutMs: 2_000,
      maxOutputBytes: 100,
    })).rejects.toThrow(/unexpected isolated workspace user home/)
  })

  it('recovers and executes from fresh non-persistent restores of the committed checkpoint', async () => {
    const { fake, runtime, sessions, snapshots, leases, clock, egress } = await setup()
    const session = await runtime.open({
      taskId: 'task-recover',
      sessionId: 'session-recover',
      idempotencyKey: 'open-recover',
      ttlMs: 120_000,
    })
    const oldCapability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['execute', 'list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const initialCreate = fake.calls.find((call) => Array.isArray(call) && call[0] === 'create') as
      [string, { tags: Record<string, string> }]
    const checkpoint = await snapshots.getCheckpoint(session.workspaceId)
    expect(checkpoint).toBeDefined()
    const orphanName = 'harness-workspace-operation-00000000-0000-4000-8000-000000000001'
    await fake.client.create({
      name: orphanName,
      persistent: false,
      source: { type: 'snapshot', snapshotId: checkpoint!.snapshotId },
      networkPolicy: 'deny-all',
      timeout: 60_000,
      snapshotExpiration: 120_000,
      keepLastSnapshots: { count: 1, deleteEvicted: true },
      tags: initialCreate[1].tags,
    })
    const stableScope = createHash('sha256').update(JSON.stringify({
      version: 2,
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
    }), 'utf8').digest('hex')
    const readerDigest = createHash('sha256').update(JSON.stringify({
      scope: stableScope,
      role: 'snapshot-reader',
      snapshotId: checkpoint!.snapshotId,
    }), 'utf8').digest('hex')
    const orphanReaderName = 'harness-snapshot-reader-00000000-0000-4000-8000-000000000003'
    await fake.client.create({
      name: orphanReaderName,
      persistent: false,
      source: { type: 'snapshot', snapshotId: checkpoint!.snapshotId },
      networkPolicy: 'deny-all',
      timeout: 60_000,
      snapshotExpiration: 120_000,
      keepLastSnapshots: { count: 1, deleteEvicted: true },
      tags: { ...initialCreate[1].tags, harness_scope: readerDigest },
    })
    const unscopedReaderName = 'harness-snapshot-reader-00000000-0000-4000-8000-000000000005'
    await fake.client.create({
      name: unscopedReaderName,
      persistent: false,
      source: { type: 'snapshot', snapshotId: checkpoint!.snapshotId },
      networkPolicy: 'deny-all',
      timeout: 60_000,
      snapshotExpiration: 120_000,
      keepLastSnapshots: { count: 1, deleteEvicted: true },
      tags: {
        harness_provider: initialCreate[1].tags.harness_provider!,
        harness_scope: readerDigest,
        harness_owner_lease: initialCreate[1].tags.harness_owner_lease!,
        harness_fence: initialCreate[1].tags.harness_fence!,
      },
    })
    const foreignName = 'harness-workspace-operation-00000000-0000-4000-8000-000000000002'
    await fake.client.create({
      name: foreignName,
      persistent: false,
      source: { type: 'snapshot', snapshotId: checkpoint!.snapshotId },
      networkPolicy: 'deny-all',
      timeout: 60_000,
      snapshotExpiration: 120_000,
      keepLastSnapshots: { count: 1, deleteEvicted: true },
      tags: {
        ...initialCreate[1].tags,
        harness_owner_lease: createHash('sha256').update(JSON.stringify({
          version: 1, ownerId: 'foreign-owner', leaseId: 'foreign-lease',
        }), 'utf8').digest('hex'),
        harness_fence: '99',
      },
    })
    clock.value += 120_001

    const provider = new VercelWorkspaceSessionProvider({
      client: fake.client,
      egress,
      sessions,
      snapshots,
      checkpoints: snapshots,
      leases,
      ownerId: 'owner-2',
      now: () => clock.value,
    })
    const recoveringRuntime = new WorkspaceRuntime({
      projectId: 'project-1',
      ownerId: 'owner-2',
      provider,
      sessions,
      leases,
      now: () => clock.value,
      maxSessionTtlMs: 300_000,
      maxCommandTimeoutMs: 10_000,
      maxOutputBytes: 1_024,
      maxCapabilityTtlMs: 60_000,
    })

    const adopted = await recoveringRuntime.recover({
      taskId: session.taskId,
      sessionId: session.sessionId,
      ttlMs: 120_000,
    })
    expect(adopted).toMatchObject({ state: 'ready', ownerId: 'owner-2', fencingToken: 2 })
    const recoveryRestore = fake.calls.find((call) =>
      Array.isArray(call) && call[0] === 'create' &&
      (call[1] as { name?: string }).name?.startsWith('harness-recovery-reader-'),
    ) as [string, { source?: { snapshotId?: string }; persistent?: boolean; networkPolicy?: string }]
    expect(recoveryRestore).toBeDefined()
    expect(recoveryRestore[1]).toMatchObject({
      source: { type: 'snapshot', snapshotId: 'snap_workspace_test_1' },
      persistent: false,
      networkPolicy: 'deny-all',
    })
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'get')).toBe(false)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'delete-sandbox' && call[1] === orphanName)).toBe(true)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'delete-sandbox' && call[1] === orphanReaderName)).toBe(true)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'delete-sandbox' && call[1] === unscopedReaderName)).toBe(false)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'delete-sandbox' && call[1] === foreignName)).toBe(false)
    expect(fake.calls).toContainEqual(['delete', { deleteOrphanSnapshots: false }])
    expect(await sessions.authorizeCapability({
      token: oldCapability.token,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      workspaceId: session.workspaceId,
      operation: 'execute',
      path: '',
      now: clock.value,
    })).toBe(false)

    const capability = await recoveringRuntime.issueCapability({
      workspaceId: adopted.workspaceId,
      operations: ['execute', 'list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    await expect(recoveringRuntime.execute(adopted.workspaceId, capability, {
      command: 'node',
      args: ['--version'],
      cwd: '.',
      timeoutMs: 2_000,
      maxOutputBytes: 100,
    })).resolves.toMatchObject({ exitCode: 0, stdout: 'ok' })
    const operationRestore = fake.calls.find((call) =>
      Array.isArray(call) && call[0] === 'create' &&
      (call[1] as { name?: string; source?: { snapshotId?: string } }).name?.startsWith('harness-workspace-operation-') &&
      Boolean((call[1] as { source?: { snapshotId?: string } }).source?.snapshotId),
    ) as [string, { source?: { snapshotId?: string }; persistent?: boolean; networkPolicy?: string }]
    expect(operationRestore).toBeDefined()
    expect(operationRestore[1]).toMatchObject({
      source: { type: 'snapshot', snapshotId: 'snap_workspace_test_1' },
      persistent: false,
      networkPolicy: 'deny-all',
    })
    expect(fake.calls.filter((call) => Array.isArray(call) && call[0] === 'get')).toHaveLength(0)
  })

  it('fails closed when provider-tag listing cannot complete during recovery', async () => {
    const { fake, runtime, sessions, snapshots, leases, clock, egress } = await setup({ listFails: true })
    const session = await runtime.open({
      taskId: 'task-recovery-list-failure',
      sessionId: 'session-recovery-list-failure',
      idempotencyKey: 'open-recovery-list-failure',
      ttlMs: 120_000,
    })
    clock.value += 120_001
    const provider = new VercelWorkspaceSessionProvider({
      client: fake.client,
      egress,
      sessions,
      snapshots,
      checkpoints: snapshots,
      leases,
      ownerId: 'owner-2',
      now: () => clock.value,
    })
    const recoveringRuntime = new WorkspaceRuntime({
      projectId: 'project-1',
      ownerId: 'owner-2',
      provider,
      sessions,
      leases,
      now: () => clock.value,
      maxSessionTtlMs: 300_000,
      maxCommandTimeoutMs: 10_000,
      maxOutputBytes: 1_024,
      maxCapabilityTtlMs: 60_000,
    })
    await expect(recoveringRuntime.recover({
      taskId: session.taskId,
      sessionId: session.sessionId,
      ttlMs: 120_000,
    })).rejects.toThrow(/previous-fence resource discovery was not complete/)
    expect((await sessions.getSession(session.workspaceId))?.fencingToken).toBe(session.fencingToken)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'create' &&
      (call[1] as { name?: string }).name?.startsWith('harness-recovery-reader-'))).toBe(false)
  })

  it('does not adopt a checkpoint when stale-fence orphan deletion is unconfirmed', async () => {
    const { fake, runtime, sessions, snapshots, leases, clock, egress } = await setup()
    const session = await runtime.open({
      taskId: 'task-recovery-delete-failure',
      sessionId: 'session-recovery-delete-failure',
      idempotencyKey: 'open-recovery-delete-failure',
      ttlMs: 120_000,
    })
    const initialCreate = fake.calls.find((call) => Array.isArray(call) && call[0] === 'create') as
      [string, { tags: Record<string, string> }]
    const checkpoint = await snapshots.getCheckpoint(session.workspaceId)
    const orphanName = 'harness-workspace-operation-00000000-0000-4000-8000-000000000004'
    await fake.client.create({
      name: orphanName,
      persistent: false,
      source: { type: 'snapshot', snapshotId: checkpoint!.snapshotId },
      networkPolicy: 'deny-all',
      timeout: 60_000,
      snapshotExpiration: 120_000,
      keepLastSnapshots: { count: 1, deleteEvicted: true },
      tags: initialCreate[1].tags,
    })
    fake.options.deleteWorkspaceOperationName = orphanName
    clock.value += 120_001
    const provider = new VercelWorkspaceSessionProvider({
      client: fake.client, egress, sessions, snapshots, checkpoints: snapshots, leases,
      ownerId: 'owner-2', now: () => clock.value,
    })
    const recoveringRuntime = new WorkspaceRuntime({
      projectId: 'project-1', ownerId: 'owner-2', provider, sessions, leases,
      now: () => clock.value, maxSessionTtlMs: 300_000,
      maxCommandTimeoutMs: 10_000, maxOutputBytes: 1_024, maxCapabilityTtlMs: 60_000,
    })
    await expect(recoveringRuntime.recover({
      taskId: session.taskId,
      sessionId: session.sessionId,
      ttlMs: 120_000,
    })).rejects.toThrow(/previous-fence sandbox cleanup was not confirmed/)
    expect((await sessions.getSession(session.workspaceId))?.fencingToken).toBe(session.fencingToken)
    expect(await snapshots.getCheckpoint(session.workspaceId)).toMatchObject({
      generation: 1,
      snapshotId: checkpoint!.snapshotId,
    })
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'create' &&
      (call[1] as { name?: string }).name?.startsWith('harness-recovery-reader-'))).toBe(false)
  })

  it('rejects recovery requests that do not match the durable session record before remote access', async () => {
    const { fake, runtime, provider, clock } = await setup()
    const session = await runtime.open({
      taskId: 'task-recovery-scope',
      sessionId: 'session-recovery-scope',
      idempotencyKey: 'open-recovery-scope',
      ttlMs: 60_000,
    })
    const forged = { ...session, taskId: 'different-task' }
    await expect(provider.recover({
      previous: forged,
      ownerId: 'owner-1',
      leaseId: 'untrusted-new-lease',
      fencingToken: 2,
      expiresAt: new Date(clock.value + 30_000).toISOString(),
    })).rejects.toThrow(/does not match the current durable session record/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'get')).toBe(false)
  })

  it('deletes the ephemeral creation sandbox when isolated-user initialization fails', async () => {
    const { fake, runtime } = await setup({ createUserFails: true })
    await expect(runtime.open({
      taskId: 'task-create-fail', sessionId: 'session-create-fail', idempotencyKey: 'open-create-fail', ttlMs: 120_000,
    })).rejects.toThrow(/user creation failed/)
    expect(fake.calls).toContainEqual(['delete', { deleteOrphanSnapshots: false }])
    expect(fake.calls.filter((call) => Array.isArray(call) && call[0] === 'delete')).toHaveLength(1)
  })

  it('blocks remote creation without project consent or the exact Vercel host allowlist', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'vercel-egress-'))
    dirs.push(dir)
    const databasePath = join(dir, 'workspace.sqlite')
    const now = () => Date.parse('2026-11-21T00:00:00.000Z')
    const leases = new SQLiteLeaseStore(databasePath, { now, maxLeaseTtlMs: 300_000 })
    const sessions = new SQLiteWorkspaceStore(databasePath, { now })
    const snapshots = new SQLiteWorkspaceSnapshotStore(databasePath, { now })
    const fake = fakeClient()
    const provider = new VercelWorkspaceSessionProvider({
      client: fake.client,
      egress: {
        async status() { return { projectId: 'project-1', consented: false } },
        assertAllowedHost() { throw new Error('must not be called without consent') },
        redact(text) { return text },
      },
      sessions,
      snapshots,
      checkpoints: snapshots,
      leases,
      ownerId: 'owner-1',
      now,
    })
    const runtime = new WorkspaceRuntime({
      projectId: 'project-1', ownerId: 'owner-1', provider, sessions, leases, now,
      maxSessionTtlMs: 300_000, maxCommandTimeoutMs: 10_000, maxOutputBytes: 1_024, maxCapabilityTtlMs: 60_000,
    })

    await expect(runtime.open({ taskId: 'task-egress', sessionId: 'session-egress', idempotencyKey: 'open-egress', ttlMs: 120_000 }))
      .rejects.toThrow(/remote egress consent is required/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'create')).toBe(false)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'get')).toBe(false)
  })

  it('blocks remote creation when the exact Vercel host is not allowlisted', async () => {
    const { fake, runtime } = await setup({}, {
      async status() { return { projectId: 'project-1', consented: true } },
      assertAllowedHost() { throw new Error('Vercel host not allowlisted') },
      redact(text) { return text },
    })
    await expect(runtime.open({
      taskId: 'task-host', sessionId: 'session-host', idempotencyKey: 'open-host', ttlMs: 120_000,
    })).rejects.toThrow(/Vercel host not allowlisted/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'create')).toBe(false)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'get')).toBe(false)
  })

  it('creates and executes from ephemeral deny-all checkpoint sandboxes', async () => {
    const { fake, runtime, snapshots } = await setup()
    const session = await runtime.open({ taskId: 'task-1', sessionId: 'session-1', idempotencyKey: 'open-1', ttlMs: 120_000 })
    expect(session).toMatchObject({ provider: 'vercel', ownerId: 'owner-1', state: 'ready' })
    const initialCheckpoint = await snapshots.getCheckpoint(session.workspaceId)
    expect(initialCheckpoint).toMatchObject({
      workspaceId: session.workspaceId,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      snapshotId: 'snap_workspace_test_1',
      generation: 1,
      expiresAt: new Date(Date.parse(session.createdAt) + 7 * 24 * 60 * 60 * 1_000).toISOString(),
    })
    expect(await snapshots.get(session.workspaceId, 'snap_workspace_test_1')).toMatchObject({
      snapshotId: 'snap_workspace_test_1',
      projectId: session.projectId,
      taskId: session.taskId,
      entries: [],
      totalBytes: 0,
    })

    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['execute', 'list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const result = await runtime.execute(session.workspaceId, capability, {
      command: 'node',
      args: ['--version'],
      cwd: '.',
      timeoutMs: 2_000,
      maxOutputBytes: 100,
    })

    expect(result).toEqual({
      exitCode: 0,
      stdout: 'ok',
      stderr: 'warn',
      stdoutBytes: 2,
      stderrBytes: 4,
      truncated: false,
      timedOut: false,
      aborted: false,
    })
    const committed = await snapshots.getCheckpoint(session.workspaceId)
    expect(committed).toMatchObject({
      generation: 2,
      snapshotId: 'snap_workspace_test_2',
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
    })
    expect(await snapshots.get(session.workspaceId, 'snap_workspace_test_2')).toMatchObject({
      snapshotId: 'snap_workspace_test_2',
      entries: [],
      totalBytes: 0,
    })
    const create = fake.calls.find((call) => Array.isArray(call) && call[0] === 'create') as [string, Record<string, unknown>]
    expect(create[1]).toMatchObject({
      persistent: false,
      networkPolicy: 'deny-all',
      keepLastSnapshots: { count: 1, deleteEvicted: true },
    })
    expect((create[1] as { name: string }).name).toMatch(/^harness-workspace-operation-/)
    expect((create[1] as { tags: Record<string, string> }).tags.harness_scope).toMatch(/^[a-f0-9]{64}$/)
    const commandRestore = fake.calls.find((call) =>
      Array.isArray(call) && call[0] === 'create' &&
      (call[1] as { source?: unknown }).source !== undefined,
    ) as [string, { source?: { snapshotId?: string }; persistent?: boolean }]
    expect(commandRestore[1]).toMatchObject({
      source: { type: 'snapshot', snapshotId: 'snap_workspace_test_1' },
      persistent: false,
    })
    expect(create[1]).not.toHaveProperty('env')
    expect(fake.calls).toContainEqual(['createUser', 'harness'])
    const run = fake.calls.find((call) => Array.isArray(call) && call[0] === 'run') as [string, { cmd: string; args: string[]; cwd: string }]
    expect(run[1]).toMatchObject({ cmd: 'node', args: ['--version'], cwd: '/home/harness/workspace' })
    expect(fake.calls).toContainEqual(['update', { networkPolicy: 'deny-all' }])
    expect(fake.calls.filter((call) => Array.isArray(call) && call[0] === 'snapshot')).toHaveLength(2)

    const closed = await runtime.close(session.workspaceId, 'test complete')
    expect(closed.confirmed).toBe(true)
    expect(fake.calls).toContainEqual(['delete', { deleteOrphanSnapshots: false }])
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'list' &&
      (call[1] as { tags?: Record<string, string> }).tags?.harness_provider === 'harness-workspace-v1')).toBe(true)
  })

  it('reconciles an exact-fence crash-orphaned operation sandbox while preserving snapshots', async () => {
    const { fake, runtime } = await setup()
    const session = await runtime.open({
      taskId: 'task-orphan-cleanup',
      sessionId: 'session-orphan-cleanup',
      idempotencyKey: 'open-orphan-cleanup',
      ttlMs: 120_000,
    })
    const original = [...fake.sandboxes.values()][0]
    expect(original).toBeDefined()
    const name = 'harness-workspace-operation-123e4567-e89b-12d3-a456-426614174000'
    fake.sandboxes.set(name, {
      ...original!,
      name,
      async delete(options) {
        fake.calls.push(['delete-orphan', options])
        fake.deleted.add(name)
      },
    })
    const result = await runtime.close(session.workspaceId, 'reconcile orphan')
    expect(result.confirmed).toBe(true)
    expect(fake.calls).toContainEqual(['delete-orphan', { deleteOrphanSnapshots: false }])
    expect(fake.deleted.has(name)).toBe(true)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'list' &&
      (call[1] as { tags?: Record<string, string> }).tags?.harness_provider === 'harness-workspace-v1')).toBe(true)
  })

  it('preserves the prior checkpoint and quarantines the workspace when command snapshot collection fails', async () => {
    const { runtime, sessions, snapshots } = await setup({
      findOutput: findRecord('l', '0', '777', '1', 'unexpected-link'),
    })
    const session = await runtime.open({
      taskId: 'task-checkpoint-failure',
      sessionId: 'session-checkpoint-failure',
      idempotencyKey: 'open-checkpoint-failure',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['execute', 'list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    await expect(runtime.execute(session.workspaceId, capability, {
      command: 'node',
      args: ['--version'],
      cwd: '.',
      timeoutMs: 2_000,
      maxOutputBytes: 100,
    })).rejects.toThrow(/symlinks and special files/)
    expect(await snapshots.getCheckpoint(session.workspaceId)).toMatchObject({
      generation: 1,
      snapshotId: 'snap_workspace_test_1',
    })
    expect((await sessions.getSession(session.workspaceId))?.state).toBe('unknown')
    await runtime.close(session.workspaceId, 'test cleanup')
  })

  it('kills the remote command when combined stdout and stderr exceed the byte cap', async () => {
    const { fake, runtime } = await setup({ stdout: 'abcdef', stderr: 'warning', waitMs: 20 })
    const session = await runtime.open({ taskId: 'task-output', sessionId: 'session-output', idempotencyKey: 'open-output', ttlMs: 120_000 })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId, operations: ['execute', 'list', 'collect'], pathPrefixes: [''], ttlMs: 30_000,
    })
    const result = await runtime.execute(session.workspaceId, capability, {
      command: 'node', args: [], cwd: '.', timeoutMs: 1_000, maxOutputBytes: 4,
    })
    expect(result).toMatchObject({ stdout: '', stdoutBytes: 0, stderrBytes: 0, truncated: true })
    expect(fake.calls).toContainEqual(['kill', 'SIGTERM'])
    await runtime.close(session.workspaceId, 'test complete')
  })

  it('redacts registered secret values before returning command output', async () => {
    const { runtime } = await setup({ stdout: 'token=known-secret' }, {
      async status() { return { projectId: 'project-1', consented: true } },
      assertAllowedHost(host) { if (host !== 'vercel.com') throw new Error('host not allowlisted') },
      redact(text) { return text.replaceAll('known-secret', '[redacted:fixture]') },
    })
    const session = await runtime.open({ taskId: 'task-redact', sessionId: 'session-redact', idempotencyKey: 'open-redact', ttlMs: 120_000 })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId, operations: ['execute', 'list', 'collect'], pathPrefixes: [''], ttlMs: 30_000,
    })
    const result = await runtime.execute(session.workspaceId, capability, {
      command: 'node', args: [], cwd: '.', timeoutMs: 1_000, maxOutputBytes: 100,
    })
    expect(result.stdout).toBe('token=[redacted:fixture]')
    expect(result.stdout).not.toContain('known-secret')
    await runtime.close(session.workspaceId, 'test complete')
  })

  it('reports command timeout only after the remote command is terminated', async () => {
    const { fake, runtime } = await setup({ waitMs: 20 })
    const session = await runtime.open({ taskId: 'task-timeout', sessionId: 'session-timeout', idempotencyKey: 'open-timeout', ttlMs: 120_000 })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId, operations: ['execute', 'list', 'collect'], pathPrefixes: [''], ttlMs: 30_000,
    })
    const result = await runtime.execute(session.workspaceId, capability, {
      command: 'node', args: [], cwd: '.', timeoutMs: 1, maxOutputBytes: 100,
    })
    expect(result).toMatchObject({ exitCode: null, timedOut: true, aborted: false })
    expect(fake.calls).toContainEqual(['kill', 'SIGTERM'])
    await runtime.close(session.workspaceId, 'test complete')
  })

  it('does not report a timeout as handled when remote termination is unconfirmed', async () => {
    const { runtime, sessions } = await setup({ waitMs: 20, killFails: true })
    const session = await runtime.open({ taskId: 'task-timeout-fail', sessionId: 'session-timeout-fail', idempotencyKey: 'open-timeout-fail', ttlMs: 120_000 })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId, operations: ['execute', 'list', 'collect'], pathPrefixes: [''], ttlMs: 30_000,
    })
    await expect(runtime.execute(session.workspaceId, capability, {
      command: 'node', args: [], cwd: '.', timeoutMs: 1, maxOutputBytes: 100,
    })).rejects.toThrow(/termination was not confirmed/)
    const unknown = await sessions.getSession(session.workspaceId)
    expect(unknown?.state).toBe('unknown')
  })

  it('requires root-scoped list and collect authority before checkpointing commands', async () => {
    const { fake, provider, runtime, sessions } = await setup()
    const session = await runtime.open({ taskId: 'task-2', sessionId: 'session-2', idempotencyKey: 'open-2', ttlMs: 120_000 })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['execute', 'list', 'collect'],
      pathPrefixes: ['src'],
      ttlMs: 30_000,
    })
    await sessions.transitionSession({
      workspaceId: session.workspaceId,
      ownerId: session.ownerId,
      leaseId: session.leaseId!,
      fencingToken: session.fencingToken!,
      expectedState: 'ready',
      nextState: 'running',
    })

    await expect(provider.execute(session.workspaceId, capability, {
      command: 'node', args: [], cwd: 'src', timeoutMs: 1_000, maxOutputBytes: 100,
    })).rejects.toThrow(/command checkpoint list capability denied/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'run')).toBe(false)
    await runtime.close(session.workspaceId, 'test cleanup')
  })

  it('rechecks durable revocation and rejects a revoked capability inside the provider', async () => {
    const { fake, provider, runtime, sessions } = await setup()
    const session = await runtime.open({ taskId: 'task-revoked', sessionId: 'session-revoked', idempotencyKey: 'open-revoked', ttlMs: 120_000 })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId, operations: ['execute', 'list', 'collect'], pathPrefixes: [''], ttlMs: 30_000,
    })
    await runtime.revokeCapability(capability.capabilityId, 'test revocation')
    await sessions.transitionSession({
      workspaceId: session.workspaceId, ownerId: session.ownerId, leaseId: session.leaseId!,
      fencingToken: session.fencingToken!, expectedState: 'ready', nextState: 'running',
    })
    await expect(provider.execute(session.workspaceId, capability, {
      command: 'node', args: [], cwd: '.', timeoutMs: 1_000, maxOutputBytes: 100,
    })).rejects.toThrow(/command capability denied/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'run')).toBe(false)
    await runtime.close(session.workspaceId, 'test cleanup')
  })

  it('rejects a stale lease fence before contacting the Vercel sandbox', async () => {
    const { fake, provider, runtime, sessions, leases } = await setup()
    const session = await runtime.open({ taskId: 'task-fence', sessionId: 'session-fence', idempotencyKey: 'open-fence', ttlMs: 120_000 })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId, operations: ['execute', 'list', 'collect'], pathPrefixes: [''], ttlMs: 30_000,
    })
    await sessions.transitionSession({
      workspaceId: session.workspaceId, ownerId: session.ownerId, leaseId: session.leaseId!,
      fencingToken: session.fencingToken!, expectedState: 'ready', nextState: 'running',
    })
    await leases.release(session.leaseId!, session.ownerId, session.fencingToken!)
    const next = await leases.acquire({
      projectId: session.projectId, resourceType: 'workspace', resourceId: session.workspaceId,
      ownerId: 'new-owner', idempotencyKey: 'new-owner-attempt', ttlMs: 120_000,
    })
    expect(next.acquired).toBe(true)
    await expect(provider.execute(session.workspaceId, capability, {
      command: 'node', args: [], cwd: '.', timeoutMs: 1_000, maxOutputBytes: 100,
    })).rejects.toThrow(/lease fencing token is stale/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'run')).toBe(false)
  })

  it('rejects a sandbox whose durable scope tags do not match the SQLite session', async () => {
    const { fake, provider, runtime, sessions } = await setup({ wrongScopeOnRestore: true })
    const session = await runtime.open({ taskId: 'task-3', sessionId: 'session-3', idempotencyKey: 'open-3', ttlMs: 120_000 })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['execute', 'list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    await sessions.transitionSession({
      workspaceId: session.workspaceId,
      ownerId: session.ownerId,
      leaseId: session.leaseId!,
      fencingToken: session.fencingToken!,
      expectedState: 'ready',
      nextState: 'running',
    })
    await expect(provider.execute(session.workspaceId, capability, {
      command: 'node', args: [], cwd: '.', timeoutMs: 1_000, maxOutputBytes: 100,
    })).rejects.toThrow(/restored operation sandbox identity/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'run')).toBe(false)
    await runtime.close(session.workspaceId, 'test cleanup')
    expect(fake.calls).toContainEqual(['delete', { deleteOrphanSnapshots: false }])
  })

  it('rejects a real path that escapes the isolated workspace root', async () => {
    const { fake, provider, runtime, sessions } = await setup({
      realpath: (path) => path.endsWith('/src') ? '/etc' : path,
    })
    const session = await runtime.open({ taskId: 'task-4', sessionId: 'session-4', idempotencyKey: 'open-4', ttlMs: 120_000 })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['execute', 'list', 'collect'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    await sessions.transitionSession({
      workspaceId: session.workspaceId,
      ownerId: session.ownerId,
      leaseId: session.leaseId!,
      fencingToken: session.fencingToken!,
      expectedState: 'ready',
      nextState: 'running',
    })

    await expect(provider.execute(session.workspaceId, capability, {
      command: 'node', args: [], cwd: 'src', timeoutMs: 1_000, maxOutputBytes: 100,
    })).rejects.toThrow(/resolves outside the workspace/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'run')).toBe(false)
    await runtime.close(session.workspaceId, 'test cleanup')
  })
 
  it('streams provider-backed workspace metadata only with a scoped list capability', async () => {
    const stdout = findRecord('f', '5', '644', '1', 'src/file with spaces.ts') +
      findRecord('d', '0', '755', '2', 'src')
    const { fake, provider, runtime } = await setup({ findOutput: stdout })
    const session = await runtime.open({
      taskId: 'task-list-files',
      sessionId: 'session-list-files',
      idempotencyKey: 'open-list-files',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['list'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const limits: WorkspaceTransferLimits = {
      maxFiles: 10,
      maxEntries: 20,
      maxFileBytes: 1_024,
      maxTotalBytes: 4_096,
      chunkBytes: 256,
    }
    const result = await provider.enumerateWorkspace(session.workspaceId, capability, limits)
    expect(result).toEqual({
      entries: [
        { path: 'src', kind: 'directory', sizeBytes: 0, mode: 0o755 },
        { path: 'src/file with spaces.ts', kind: 'file', sizeBytes: 5, mode: 0o644 },
      ],
      fileCount: 1,
      totalBytes: 5,
    })
    const findCall = fake.calls.find((call) => Array.isArray(call) && call[0] === 'run') as [string, { cmd: string; args: string[]; cwd: string }] | undefined
    expect(findCall?.[1].cmd).toBe('find')
    expect(findCall?.[1].args).toContain('-printf')
    expect(findCall?.[1].args).toContain('workspace')
    expect(findCall?.[1].args).toContain('%y\\0%s\\0%#m\\0%n\\0%P\\0')
    expect(findCall?.[1].cwd).toBe('/home/harness')
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'readdir')).toBe(false)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'snapshot')).toBe(true)
    await runtime.close(session.workspaceId, 'test cleanup')
  })

  it('rejects workspace enumeration without list authorization before remote access', async () => {
    const { fake, provider, runtime } = await setup()
    const session = await runtime.open({
      taskId: 'task-list-denied',
      sessionId: 'session-list-denied',
      idempotencyKey: 'open-list-denied',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['read'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const limits: WorkspaceTransferLimits = {
      maxFiles: 10,
      maxEntries: 20,
      maxFileBytes: 1_024,
      maxTotalBytes: 4_096,
      chunkBytes: 256,
    }
    await expect(provider.enumerateWorkspace(session.workspaceId, capability, limits)).rejects.toThrow(/list capability/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'readdir')).toBe(false)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'run')).toBe(false)
    await runtime.close(session.workspaceId, 'test cleanup')
  })


  it('rejects an oversized directory before sorting names or issuing per-entry metadata calls', async () => {
    const { fake, provider, runtime } = await setup({
      findOutput: findRecord('f', '1', '644', '1', 'a.ts') +
        findRecord('f', '1', '644', '1', 'b.ts') +
        findRecord('f', '1', '644', '1', 'c.ts'),
    })
    const session = await runtime.open({
      taskId: 'task-list-entry-overflow',
      sessionId: 'session-list-entry-overflow',
      idempotencyKey: 'open-list-entry-overflow',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['list'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const limits: WorkspaceTransferLimits = {
      maxFiles: 2,
      maxEntries: 2,
      maxFileBytes: 1_024,
      maxTotalBytes: 4_096,
      chunkBytes: 256,
    }

    await expect(provider.enumerateWorkspace(session.workspaceId, capability, limits))
      .rejects.toThrow(/entry count exceeds its limit/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'run')).toBe(true)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'lstat')).toBe(false)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'snapshot')).toBe(true)
    await runtime.close(session.workspaceId, 'test cleanup')
  })

  it('bounds stderr from the remote workspace enumeration command', async () => {
    const { fake, provider, runtime } = await setup({ stdout: '', stderr: 'x'.repeat(64 * 1024 + 1) })
    const session = await runtime.open({
      taskId: 'task-list-stderr-limit',
      sessionId: 'session-list-stderr-limit',
      idempotencyKey: 'open-list-stderr-limit',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['list'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const limits: WorkspaceTransferLimits = {
      maxFiles: 10,
      maxEntries: 20,
      maxFileBytes: 1_024,
      maxTotalBytes: 4_096,
      chunkBytes: 256,
    }
    await expect(provider.enumerateWorkspace(session.workspaceId, capability, limits))
      .rejects.toThrow(/stderr exceeds its limit/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'kill')).toBe(true)
    await runtime.close(session.workspaceId, 'test cleanup')
  })

  it('rejects hard-linked files that could alias secret paths outside the workspace', async () => {
    const { fake, provider, runtime } = await setup({
      findOutput: findRecord('f', '1', '644', '2', 'src.ts'),
    })
    const session = await runtime.open({
      taskId: 'task-list-hardlink',
      sessionId: 'session-list-hardlink',
      idempotencyKey: 'open-list-hardlink',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['list'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const limits: WorkspaceTransferLimits = {
      maxFiles: 2,
      maxEntries: 2,
      maxFileBytes: 1_024,
      maxTotalBytes: 4_096,
      chunkBytes: 256,
    }

    await expect(provider.enumerateWorkspace(session.workspaceId, capability, limits))
      .rejects.toThrow(/hard-linked files are not transferable/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'snapshot')).toBe(true)
    await runtime.close(session.workspaceId, 'test cleanup')
  })

  it('rejects invalid transfer limits before contacting the remote sandbox', async () => {
    const { fake, provider, runtime } = await setup()
    const session = await runtime.open({
      taskId: 'task-list-limits',
      sessionId: 'session-list-limits',
      idempotencyKey: 'open-list-limits',
      ttlMs: 120_000,
    })
    const capability = await runtime.issueCapability({
      workspaceId: session.workspaceId,
      operations: ['list'],
      pathPrefixes: [''],
      ttlMs: 30_000,
    })
    const invalidLimits: WorkspaceTransferLimits = {
      maxFiles: 0,
      maxEntries: 20,
      maxFileBytes: 1_024,
      maxTotalBytes: 4_096,
      chunkBytes: 256,
    }
    await expect(provider.enumerateWorkspace(session.workspaceId, capability, invalidLimits)).rejects.toThrow(/maxFiles/)
    expect(fake.calls.some((call) => Array.isArray(call) && call[0] === 'get')).toBe(false)
    await runtime.close(session.workspaceId, 'test cleanup')
  })

})
