/** Checkpointed, task-scoped Vercel Sandbox workspace session provider. */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import type {
  CreateWorkspaceSessionInput,
  LeaseStore,
  WorkspaceCapability,
  WorkspaceCommand,
  WorkspaceCommandResult,
  WorkspaceOperation,
  WorkspaceSession,
  WorkspaceSessionProvider,
  WorkspaceSessionStore,
  RecoverWorkspaceSessionInput,
  WorkspaceTransferLimits,
  WorkspaceTransferScope,
  WorkspaceSnapshotManifest,
  WorkspaceSnapshotStore,
  WorkspaceCheckpoint,
  WorkspaceCheckpointStore,
  WorkspaceTransferFile,
  WorkspaceTransferChunk,
  WorkspaceChange,
  WorkspaceChangeSet,
  WorkspaceTransferProvider,
  WorkspaceApplyRequest,
  WorkspaceApplyResult,
} from '../../architecture/contracts.js'
import { isWorkspaceTransferPathAllowed, validateWorkspaceSnapshotManifest, validateWorkspaceTransferLimits, WORKSPACE_TRANSFER_HARD_LIMITS } from '../app-core/workspace-transfer.js'
import { createWorkspaceSnapshotManifestFromTree, enumerateWorkspaceTreeFromFindOutput, type WorkspaceTreeEntry, type WorkspaceTreeEnumeration, type VercelWorkspaceFileSystem } from './workspace-filesystem.js'
import { cleanupWorkspaceTransferStaging, createWorkspaceTransferReadFile, hashWorkspaceTransferFile, writeWorkspaceTransferFileToStdin, type WorkspaceStdinCommand } from './transfer-streams.js'
import { WORKSPACE_DELETE_SCRIPT, WORKSPACE_INSTALL_SCRIPT, WORKSPACE_WRITE_SCRIPT } from './guest-transfer.js'

const PROVIDER_TAG = 'harness-workspace-v1'
const WORKSPACE_USER = 'harness'
const MAX_SESSION_COMMAND_TIMEOUT_MS = 45 * 60 * 1_000
const MAX_WORKSPACE_TTL_MS = 7 * 24 * 60 * 60 * 1_000
const MAX_CAPABILITY_TTL_MS = 60 * 60 * 1_000
const MAX_COMMAND_OUTPUT_BYTES = 64 * 1024 * 1024
const MAX_WORKSPACE_FIND_STDERR_BYTES = 64 * 1024
const MAX_SANDBOX_TIMEOUT_MS = 45 * 60 * 1_000
const DEFAULT_SANDBOX_TIMEOUT_MS = 15 * 60 * 1_000
const DEFAULT_SNAPSHOT_EXPIRATION_MS = 7 * 24 * 60 * 60 * 1_000
const MAX_PROVIDER_SANDBOX_SCAN = 10_000

export interface VercelWorkspaceCommand {
  logs(options?: { signal?: AbortSignal }): AsyncIterable<{ stream: 'stdout' | 'stderr'; data: string }>
  wait(options?: { signal?: AbortSignal }): Promise<{ exitCode: number | null }>
  writeStdin?(data: Uint8Array): Promise<void>
  closeStdin?(): Promise<void>
  kill(signal?: 'SIGHUP' | 'SIGINT' | 'SIGQUIT' | 'SIGKILL' | 'SIGTERM' | 'SIGCONT' | 'SIGSTOP' | number): Promise<void>
}

export interface VercelWorkspaceUser {
  readonly homeDir: string
  mkDir(path: string, options?: { signal?: AbortSignal }): Promise<void>
  runCommand(options: {
    cmd: string
    args: string[]
    cwd?: string
    timeoutMs?: number
    signal?: AbortSignal
    stdin?: true
    detached: true
  }): Promise<VercelWorkspaceCommand>
}

export interface VercelWorkspaceSandbox {
  readonly name: string
  readonly tags?: Record<string, string>
  createUser(username: string, options?: { signal?: AbortSignal }): Promise<VercelWorkspaceUser>
  asUser(username: string): VercelWorkspaceUser
  update(options: { networkPolicy: 'deny-all'; timeout?: number; tags?: Record<string, string> }): Promise<void>
  snapshot(options: { expiration: number }): Promise<{ readonly snapshotId: string; readonly status: 'created' | 'deleted' | 'failed' }>
  delete(options?: { deleteOrphanSnapshots?: boolean }): Promise<void>
  fs: VercelWorkspaceFileSystem
}

export interface VercelWorkspaceClient {
  create(options: {
    name: string
    persistent: boolean
    networkPolicy: 'deny-all'
    timeout: number
    snapshotExpiration: number
    keepLastSnapshots: { count: 1; deleteEvicted: true }
    tags: Record<string, string>
    source?: { readonly type: 'snapshot'; readonly snapshotId: string }
    signal?: AbortSignal
  }): Promise<VercelWorkspaceSandbox>
  list(options: { tags: { harness_provider: string }; signal?: AbortSignal }): Promise<AsyncIterable<VercelWorkspaceSandbox>>
}

export interface VercelWorkspaceEgressGate {
  status(): Promise<{ readonly projectId: string; readonly consented: boolean }>
  assertAllowedHost(host: string): void
  redact(text: string): string
}

export interface VercelWorkspaceProviderOptions {
  /** Project-scoped consent and exact host allowlist gate. */
  readonly egress: VercelWorkspaceEgressGate
  /** Injected SDK client for tests or controlled integrations. */
  readonly client?: VercelWorkspaceClient
  readonly sessions: WorkspaceSessionStore
  /** Durable provider-snapshot to manifest mapping. */
  readonly snapshots?: WorkspaceSnapshotStore
  /** Fenced pointer to the last committed provider snapshot. */
  readonly checkpoints?: WorkspaceCheckpointStore
  readonly leases: LeaseStore
  readonly ownerId: string
  readonly now?: () => number
  /** Per-operation VM timeout for non-persistent checkpoint restores. */
  readonly sandboxTimeoutMs?: number
  readonly snapshotExpirationMs?: number
}

interface Capture {
  stdout: string
  stderr: string
  stdoutBytes: number
  stderrBytes: number
  truncated: boolean
}

class CombinedTextCapture {
  private stdout = ''
  private stderr = ''
  private used = 0
  private stdoutBytes = 0
  private stderrBytes = 0
  truncated = false

  constructor(private readonly limit: number) {}

  write(stream: 'stdout' | 'stderr', chunk: string): void {
    if (this.truncated || !chunk) return
    let kept = ''
    for (const char of chunk) {
      const size = Buffer.byteLength(char, 'utf8')
      if (this.used + size > this.limit) {
        this.truncated = true
        break
      }
      kept += char
      this.used += size
      if (stream === 'stdout') this.stdoutBytes += size
      else this.stderrBytes += size
    }
    if (stream === 'stdout') this.stdout += kept
    else this.stderr += kept
  }

  result(): Capture {
    return {
      stdout: this.stdout,
      stderr: this.stderr,
      stdoutBytes: this.stdoutBytes,
      stderrBytes: this.stderrBytes,
      truncated: this.truncated,
    }
  }
}

function finalizeCapture(capture: Capture, redact: (text: string) => string, limit: number): Capture {
  const bounded = new CombinedTextCapture(limit)
  bounded.write('stdout', redact(capture.stdout))
  bounded.write('stderr', redact(capture.stderr))
  const result = bounded.result()
  const truncated = capture.truncated || result.truncated
  if (truncated) {
    // Do not return a tail that may contain only a prefix of a registered secret.
    return {
      stdout: '',
      stderr: '',
      stdoutBytes: 0,
      stderrBytes: 0,
      truncated: true,
    }
  }
  return result
}

function hasSortedPathDescendant(paths: readonly string[], parentPath: string): boolean {
  const prefix = parentPath + '/'
  let low = 0
  let high = paths.length
  while (low < high) {
    const middle = low + ((high - low) >> 1)
    if (paths[middle]! < prefix) low = middle + 1
    else high = middle
  }
  return low < paths.length && paths[low]!.startsWith(prefix)
}

function canonicalRelativePath(value: string): boolean {
  if (typeof value !== 'string' || value.length === 0 || value.length > 1_024 ||
      value.includes('\0') || value.includes('\\') || value.startsWith('/') || /^[A-Za-z]:/.test(value)) return false
  return !value.split('/').some((part) => !part || part === '.' || part === '..')
}

function canonicalWorkspacePath(value: string): boolean {
  return value === '.' || canonicalRelativePath(value)
}

function scopeDigest(session: Pick<WorkspaceSession, 'workspaceId' | 'projectId' | 'taskId' | 'sessionId'>): string {
  return createHash('sha256').update(JSON.stringify({
    version: 2,
    workspaceId: session.workspaceId,
    projectId: session.projectId,
    taskId: session.taskId,
    sessionId: session.sessionId,
  }), 'utf8').digest('hex')
}

/** Version-one tags included the owner fence in the scope hash. */
function legacyScopeDigest(session: Pick<WorkspaceSession,
  'workspaceId' | 'projectId' | 'taskId' | 'sessionId' | 'ownerId' | 'leaseId' | 'fencingToken'
>): string {
  return createHash('sha256').update(JSON.stringify({
    version: 1,
    workspaceId: session.workspaceId,
    projectId: session.projectId,
    taskId: session.taskId,
    sessionId: session.sessionId,
    ownerId: session.ownerId,
    leaseId: session.leaseId,
    fencingToken: session.fencingToken,
  }), 'utf8').digest('hex')
}

function ownerLeaseDigest(session: Pick<WorkspaceSession, 'ownerId' | 'leaseId'>): string {
  return createHash('sha256').update(JSON.stringify({
    version: 1,
    ownerId: session.ownerId,
    leaseId: session.leaseId,
  }), 'utf8').digest('hex')
}

function scopeTags(session: WorkspaceSession): Record<string, string> {
  if (!session.leaseId || !Number.isSafeInteger(session.fencingToken)) throw new Error('vercel-workspace: cannot tag a session without a lease fence')
  return {
    harness_provider: PROVIDER_TAG,
    harness_workspace_scope: scopeDigest(session),
    harness_scope: scopeDigest(session),
    harness_owner_lease: ownerLeaseDigest(session),
    harness_fence: String(session.fencingToken),
  }
}

function snapshotReaderScopeDigest(
  session: Pick<WorkspaceSession, 'workspaceId' | 'projectId' | 'taskId' | 'sessionId'>,
  snapshotId: string,
): string {
  return createHash('sha256').update(JSON.stringify({
    scope: scopeDigest(session),
    role: 'snapshot-reader',
    snapshotId,
  }), 'utf8').digest('hex')
}

function legacyCompositeSnapshotReaderScopeDigest(
  session: Pick<WorkspaceSession, 'workspaceId' | 'projectId' | 'taskId' | 'sessionId'>,
  snapshotId: string,
): string {
  return scopeDigest(session) + ':' + snapshotReaderScopeDigest(session, snapshotId)
}

function assertWorkspaceUserHome(user: VercelWorkspaceUser): VercelWorkspaceUser {
  const expected = posix.join('/home', WORKSPACE_USER)
  if (user.homeDir !== expected) {
    throw new Error('vercel-workspace: SDK returned an unexpected isolated workspace user home')
  }
  return user
}

function notFound(error: unknown): boolean {
  const value = error as { status?: number; statusCode?: number; code?: string; name?: string }
  return value?.status === 404 || value?.statusCode === 404 || value?.code === 'NOT_FOUND' || value?.name === 'NotFoundError'
}

class WorkspaceTransferUnsafeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkspaceTransferUnsafeError'
  }
}

function detail(error: unknown): string {
  return String((error as { message?: unknown })?.message ?? error).slice(0, 300)
}

function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(signal.reason ?? new Error('workspace command aborted'))
  return new Promise<T>((resolve, reject) => {
    const cleanup = () => signal.removeEventListener('abort', onAbort)
    const onAbort = () => { cleanup(); reject(signal.reason ?? new Error('workspace command aborted')) }
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
    promise.then(
      (value) => { cleanup(); resolve(value) },
      (error) => { cleanup(); reject(error) },
    )
  })
}

async function loadClient(): Promise<VercelWorkspaceClient> {
  let mod: any
  try {
    mod = await import('@vercel/sandbox' as string)
  } catch {
    throw new Error('vercel-workspace: install @vercel/sandbox and configure Vercel authentication')
  }
  if (!mod?.Sandbox || typeof mod.Sandbox.create !== 'function' ||
      typeof mod.Sandbox.list !== 'function') {
    throw new Error('vercel-workspace: installed SDK must expose Sandbox.create and Sandbox.list')
  }
  const token = process.env.VERCEL_TOKEN
  const teamId = process.env.VERCEL_TEAM_ID
  const projectId = process.env.VERCEL_PROJECT_ID
  if (!token || !teamId || !projectId) {
    throw new Error('vercel-workspace: set VERCEL_TOKEN, VERCEL_TEAM_ID, and VERCEL_PROJECT_ID in the host environment')
  }
  return {
    create: (options) => mod.Sandbox.create({ ...options, token, teamId, projectId }),
    list: (options) => mod.Sandbox.list({ ...options, token, teamId, projectId }),
  }
}

/**
 * Task-scoped Vercel Sandbox operations restored from durable checkpoint snapshots.
 * SDK handles and credentials remain in the host process; guest commands run as
 * a dedicated unprivileged Linux user. SQLite session/capability metadata and
 * lease fences are rechecked before every operation.
 */
export class VercelWorkspaceSessionProvider implements WorkspaceSessionProvider, WorkspaceTransferProvider {
  readonly name = 'vercel'
  private readonly sessions: WorkspaceSessionStore
  private readonly snapshots?: WorkspaceSnapshotStore
  private readonly checkpoints?: WorkspaceCheckpointStore
  private readonly leases: LeaseStore
  private readonly ownerId: string
  private readonly egress: VercelWorkspaceEgressGate
  private readonly now: () => number
  private readonly sandboxTimeoutMs: number
  private readonly snapshotExpirationMs: number
  private client?: VercelWorkspaceClient
  private clientPromise?: Promise<VercelWorkspaceClient>

  constructor(options: VercelWorkspaceProviderOptions) {
    if (!options.sessions || !options.leases || !options.egress) throw new TypeError('vercel-workspace: session store, lease store, and egress gate are required')
    if (typeof options.ownerId !== 'string' || !options.ownerId.trim() || options.ownerId !== options.ownerId.trim() || options.ownerId.length > 256) {
      throw new TypeError('vercel-workspace: ownerId is required')
    }
    this.sessions = options.sessions
    this.snapshots = options.snapshots
    this.checkpoints = options.checkpoints
    this.leases = options.leases
    this.ownerId = options.ownerId
    this.egress = options.egress
    this.now = options.now ?? Date.now
    this.sandboxTimeoutMs = options.sandboxTimeoutMs ?? DEFAULT_SANDBOX_TIMEOUT_MS
    this.snapshotExpirationMs = options.snapshotExpirationMs ?? DEFAULT_SNAPSHOT_EXPIRATION_MS
    if (!Number.isSafeInteger(this.sandboxTimeoutMs) || this.sandboxTimeoutMs < 1_000 || this.sandboxTimeoutMs > MAX_SANDBOX_TIMEOUT_MS) {
      throw new RangeError('vercel-workspace: sandboxTimeoutMs must be from 1000 ms to 45 minutes')
    }
    if (!Number.isSafeInteger(this.snapshotExpirationMs) || this.snapshotExpirationMs < 1_000 || this.snapshotExpirationMs > MAX_WORKSPACE_TTL_MS) {
      throw new RangeError('vercel-workspace: snapshotExpirationMs must be from 1000 ms to 7 days')
    }
    if (options.client) this.client = options.client
  }

  private async getClient(): Promise<VercelWorkspaceClient> {
    if (this.client) return this.client
    this.clientPromise ??= loadClient()
    this.client = await this.clientPromise
    return this.client
  }

  private async stopSandbox(sandbox: VercelWorkspaceSandbox, projectId: string): Promise<string> {
    await this.assertEgress(projectId)
    const snapshot = await sandbox.snapshot({ expiration: this.snapshotExpirationMs })
    if (!snapshot || snapshot.status !== 'created' || typeof snapshot.snapshotId !== 'string' ||
        !/^snap_[A-Za-z0-9_-]{1,200}$/.test(snapshot.snapshotId)) {
      throw new WorkspaceTransferUnsafeError('vercel-workspace: provider did not confirm a valid snapshot')
    }
    return snapshot.snapshotId
  }

  private async withTransferLock<T>(workspaceId: string, operation: () => Promise<T>): Promise<T> {
    const session = await this.assertSession(workspaceId, ['ready'])
    const transfer = await this.sessions.transitionSession({
      workspaceId,
      ownerId: this.ownerId,
      leaseId: session.leaseId!,
      fencingToken: session.fencingToken!,
      expectedState: 'ready',
      nextState: 'transferring',
    })
    try {
      const result = await operation()
      if (!await this.leases.isCurrent(transfer.leaseId!, this.ownerId, transfer.fencingToken!)) {
        throw new Error('vercel-workspace: transfer lease expired before completion')
      }
      await this.sessions.transitionSession({
        workspaceId,
        ownerId: this.ownerId,
        leaseId: transfer.leaseId!,
        fencingToken: transfer.fencingToken!,
        expectedState: 'transferring',
        nextState: 'ready',
      })
      return result
    } catch (error) {
      if (await this.leases.isCurrent(transfer.leaseId!, this.ownerId, transfer.fencingToken!)) {
        try {
          await this.sessions.transitionSession({
            workspaceId,
            ownerId: this.ownerId,
            leaseId: transfer.leaseId!,
            fencingToken: transfer.fencingToken!,
            expectedState: 'transferring',
            nextState: error instanceof WorkspaceTransferUnsafeError ? 'unknown' : 'ready',
          })
        } catch { /* retain a newer fence or an independently closing session */ }
      }
      throw error
    }
  }

  private async *withTransferLockStream<T>(
    workspaceId: string,
    operation: () => AsyncIterable<T>,
  ): AsyncGenerator<T> {
    const session = await this.assertSession(workspaceId, ['ready'])
    const transfer = await this.sessions.transitionSession({
      workspaceId,
      ownerId: this.ownerId,
      leaseId: session.leaseId!,
      fencingToken: session.fencingToken!,
      expectedState: 'ready',
      nextState: 'transferring',
    })
    let finalized = false
    try {
      for await (const value of operation()) yield value
      if (!await this.leases.isCurrent(transfer.leaseId!, this.ownerId, transfer.fencingToken!)) {
        throw new Error('vercel-workspace: transfer lease expired before stream completion')
      }
      await this.sessions.transitionSession({
        workspaceId,
        ownerId: this.ownerId,
        leaseId: transfer.leaseId!,
        fencingToken: transfer.fencingToken!,
        expectedState: 'transferring',
        nextState: 'ready',
      })
      finalized = true
    } catch (error) {
      if (await this.leases.isCurrent(transfer.leaseId!, this.ownerId, transfer.fencingToken!)) {
        try {
          await this.sessions.transitionSession({
            workspaceId,
            ownerId: this.ownerId,
            leaseId: transfer.leaseId!,
            fencingToken: transfer.fencingToken!,
            expectedState: 'transferring',
            nextState: error instanceof WorkspaceTransferUnsafeError ? 'unknown' : 'ready',
          })
        } catch { /* retain a newer fence or an independently closing session */ }
      }
      finalized = true
      throw error
    } finally {
      if (!finalized && await this.leases.isCurrent(transfer.leaseId!, this.ownerId, transfer.fencingToken!)) {
        await this.sessions.transitionSession({
          workspaceId,
          ownerId: this.ownerId,
          leaseId: transfer.leaseId!,
          fencingToken: transfer.fencingToken!,
          expectedState: 'transferring',
          nextState: 'ready',
        })
      }
    }
  }

  private async assertSession(
    workspaceId: string,
    states: readonly WorkspaceSession['state'][],
  ): Promise<WorkspaceSession> {
    const session = await this.sessions.getSession(workspaceId)
    if (!session || session.provider !== this.name || session.ownerId !== this.ownerId ||
        !session.leaseId || !Number.isSafeInteger(session.fencingToken) || !states.includes(session.state)) {
      throw new Error('vercel-workspace: workspace session is missing, stale, or in an invalid state')
    }
    if (!await this.leases.isCurrent(session.leaseId, this.ownerId, session.fencingToken!)) {
      throw new Error('vercel-workspace: workspace lease fencing token is stale')
    }
    return session
  }

  private async assertEgress(projectId: string): Promise<void> {
    const status = await this.egress.status()
    if (status.projectId !== projectId || status.consented !== true) {
      throw new Error('vercel-workspace: project-scoped remote egress consent is required')
    }
    this.egress.assertAllowedHost('vercel.com')
  }

  private assertSandboxScope(sandbox: VercelWorkspaceSandbox, session: WorkspaceSession): void {
    const tags = sandbox.tags
    const stableScope = tags?.['harness_scope'] === scopeDigest(session) &&
      (tags?.['harness_workspace_scope'] === undefined || tags['harness_workspace_scope'] === scopeDigest(session))
    const currentOwnerLease = tags?.['harness_owner_lease'] === ownerLeaseDigest(session) ||
      (tags?.['harness_owner'] === session.ownerId && tags?.['harness_lease'] === session.leaseId)
    const current = stableScope && currentOwnerLease &&
      tags?.['harness_fence'] === String(session.fencingToken)
    const legacy = tags?.['harness_scope'] === legacyScopeDigest(session) &&
      tags['harness_owner_lease'] === undefined && tags['harness_owner'] === undefined &&
      tags['harness_lease'] === undefined && tags['harness_fence'] === undefined
    if (sandbox.name !== session.workspaceId || tags?.['harness_provider'] !== PROVIDER_TAG || (!current && !legacy)) {
      throw new Error('vercel-workspace: remote sandbox identity does not match the durable workspace scope')
    }
  }

  private assertSnapshotReaderScope(
    sandbox: VercelWorkspaceSandbox,
    session: WorkspaceSession,
    snapshotId: string,
    readerName: string,
  ): void {
    const tags = sandbox.tags
    const stableScope = tags?.['harness_workspace_scope'] === scopeDigest(session) ||
      tags?.['harness_scope'] === legacyCompositeSnapshotReaderScopeDigest(session, snapshotId)
    const readerScope = tags?.['harness_scope'] === snapshotReaderScopeDigest(session, snapshotId) ||
      tags?.['harness_scope'] === legacyCompositeSnapshotReaderScopeDigest(session, snapshotId)
    const currentOwnerLease = tags?.['harness_owner_lease'] === ownerLeaseDigest(session) ||
      (tags?.['harness_owner'] === session.ownerId && tags?.['harness_lease'] === session.leaseId)
    if (sandbox.name !== readerName || tags?.['harness_provider'] !== PROVIDER_TAG ||
        !stableScope || !readerScope || !currentOwnerLease ||
        tags['harness_fence'] !== String(session.fencingToken)) {
      throw new Error('vercel-workspace: snapshot reader identity does not match the workspace fence and snapshot')
    }
  }

  private assertEphemeralWorkspaceScope(
    sandbox: VercelWorkspaceSandbox,
    session: WorkspaceSession,
    name: string,
  ): void {
    const tags = sandbox.tags
    const stableScope = tags?.['harness_scope'] === scopeDigest(session) &&
      (tags?.['harness_workspace_scope'] === undefined || tags['harness_workspace_scope'] === scopeDigest(session))
    const currentOwnerLease = tags?.['harness_owner_lease'] === ownerLeaseDigest(session) ||
      (tags?.['harness_owner'] === session.ownerId && tags?.['harness_lease'] === session.leaseId)
    if (sandbox.name !== name || !name.startsWith('harness-workspace-operation-') ||
        tags?.['harness_provider'] !== PROVIDER_TAG ||
        !stableScope || !currentOwnerLease ||
        tags['harness_fence'] !== String(session.fencingToken)) {
      throw new Error('vercel-workspace: restored operation sandbox identity does not match the active workspace fence')
    }
  }

  private async restoreCheckpointSandbox(
    session: WorkspaceSession,
    signal?: AbortSignal,
  ): Promise<VercelWorkspaceSandbox> {
    if (!this.snapshots || !this.checkpoints) {
      throw new Error('vercel-workspace: snapshot and checkpoint stores are required to restore a workspace')
    }
    const checkpoint = await this.checkpoints.getCheckpoint(session.workspaceId)
    if (!checkpoint || checkpoint.workspaceId !== session.workspaceId ||
        checkpoint.projectId !== session.projectId || checkpoint.taskId !== session.taskId ||
        checkpoint.sessionId !== session.sessionId || checkpoint.expiresAt !== session.expiresAt ||
        Date.parse(checkpoint.expiresAt) <= this.now() ||
        !Number.isSafeInteger(checkpoint.generation) || checkpoint.generation < 1 ||
        typeof checkpoint.snapshotId !== 'string' || !/^snap_[A-Za-z0-9_-]{1,200}$/.test(checkpoint.snapshotId)) {
      throw new WorkspaceTransferUnsafeError('vercel-workspace: active durable checkpoint is missing or invalid')
    }
    const manifest = await this.snapshots.get(session.workspaceId, checkpoint.snapshotId)
    if (!manifest || manifest.snapshotId !== checkpoint.snapshotId ||
        manifest.projectId !== session.projectId || manifest.taskId !== session.taskId) {
      throw new WorkspaceTransferUnsafeError('vercel-workspace: active checkpoint manifest is missing or outside the workspace scope')
    }
    validateWorkspaceSnapshotManifest(manifest, WORKSPACE_TRANSFER_HARD_LIMITS)
    if (!await this.leases.isCurrent(session.leaseId!, session.ownerId, session.fencingToken!)) {
      throw new WorkspaceTransferUnsafeError('vercel-workspace: active workspace lease is stale before checkpoint restore')
    }
    const name = 'harness-workspace-operation-' + randomUUID()
    await this.assertEgress(session.projectId)
    const sandbox = await (await this.getClient()).create({
      name,
      persistent: false,
      source: { type: 'snapshot', snapshotId: checkpoint.snapshotId },
      networkPolicy: 'deny-all',
      timeout: Math.min(this.sandboxTimeoutMs, DEFAULT_SANDBOX_TIMEOUT_MS),
      snapshotExpiration: this.snapshotExpirationMs,
      keepLastSnapshots: { count: 1, deleteEvicted: true },
      tags: scopeTags(session),
      signal,
    })
    try {
      this.assertEphemeralWorkspaceScope(sandbox, session, name)
      await this.assertEgress(session.projectId)
      await sandbox.update({ networkPolicy: 'deny-all' })
      const user = assertWorkspaceUserHome(sandbox.asUser(WORKSPACE_USER))
      const root = posix.join(user.homeDir, 'workspace')
      if (await sandbox.fs.realpath(root, { signal }) !== root) {
        throw new Error('vercel-workspace: restored workspace root escaped its dedicated home')
      }
      return sandbox
    } catch (error) {
      try { await sandbox.delete({ deleteOrphanSnapshots: false }) }
      catch (cleanupError) {
        throw new WorkspaceTransferUnsafeError('vercel-workspace: checkpoint restore validation failed (' +
          detail(error) + '); sandbox cleanup was not confirmed (' + detail(cleanupError) + ')')
      }
      throw error
    }
  }


  private async reconcilePreviousFenceSandboxes(
    previous: WorkspaceSession,
    next: { readonly ownerId: string; readonly leaseId: string; readonly fencingToken: number },
    signal?: AbortSignal,
  ): Promise<void> {
    if (!previous.leaseId || !Number.isSafeInteger(previous.fencingToken)) {
      throw new WorkspaceTransferUnsafeError('vercel-workspace: previous workspace fence is incomplete')
    }
    if (await this.leases.isCurrent(previous.leaseId, previous.ownerId, previous.fencingToken!)) {
      throw new WorkspaceTransferUnsafeError('vercel-workspace: previous workspace lease became current during orphan reconciliation')
    }
    if (!await this.leases.isCurrent(next.leaseId, next.ownerId, next.fencingToken)) {
      throw new WorkspaceTransferUnsafeError('vercel-workspace: replacement workspace lease is stale during orphan reconciliation')
    }

    const stableDigest = scopeDigest(previous)
    const legacyDigest = legacyScopeDigest(previous)
    const knownName = (name: string): boolean =>
      name === previous.workspaceId ||
      /^harness-workspace-operation-[0-9a-f-]{36}$/.test(name) ||
      /^hwsr-[a-f0-9]{24}$/.test(name) ||
      /^harness-(?:snapshot|checkpoint|recovery)-reader-[0-9a-f-]{36}$/.test(name)
    const matches: VercelWorkspaceSandbox[] = []
    let scanned = 0
    try {
      signal?.throwIfAborted()
      await this.assertEgress(previous.projectId)
      const resources = await (await this.getClient()).list({
        tags: { harness_provider: PROVIDER_TAG },
        signal,
      })
      for await (const sandbox of resources) {
        signal?.throwIfAborted()
        if (++scanned > MAX_PROVIDER_SANDBOX_SCAN) {
          throw new WorkspaceTransferUnsafeError('vercel-workspace: provider sandbox scan exceeded its safety limit')
        }
        const tags = sandbox.tags
        if (tags?.['harness_provider'] !== PROVIDER_TAG) continue
        const readerName = /^harness-(?:snapshot|checkpoint|recovery)-reader-[0-9a-f-]{36}$/.test(sandbox.name)
        const scopeTag = tags['harness_scope']
        const legacyCompositeReaderScope = readerName && typeof scopeTag === 'string' &&
          scopeTag.startsWith(stableDigest + ':') &&
          /^[a-f0-9]{64}$/.test(scopeTag.slice(stableDigest.length + 1))
        const readerScope = readerName && tags['harness_workspace_scope'] === stableDigest &&
          typeof scopeTag === 'string' && /^[a-f0-9]{64}$/.test(scopeTag)
        const stableScope = (tags['harness_workspace_scope'] === stableDigest &&
          (scopeTag === stableDigest || readerScope)) || scopeTag === stableDigest ||
          legacyCompositeReaderScope
        const legacyScope = sandbox.name === previous.workspaceId && scopeTag === legacyDigest
        if (!stableScope && !legacyScope) continue
        const exactPreviousFence = stableScope &&
          (tags['harness_owner_lease'] === ownerLeaseDigest(previous) ||
            (tags['harness_owner'] === previous.ownerId && tags['harness_lease'] === previous.leaseId)) &&
          tags['harness_fence'] === String(previous.fencingToken)
        const exactLegacyFence = legacyScope &&
          tags['harness_owner_lease'] === undefined && tags['harness_owner'] === undefined &&
          tags['harness_lease'] === undefined &&
          tags['harness_fence'] === undefined
        if (!exactPreviousFence && !exactLegacyFence) continue
        if (!knownName(sandbox.name)) {
          throw new WorkspaceTransferUnsafeError(
            'vercel-workspace: previous-fence resource has an unknown name; refusing orphan cleanup',
          )
        }
        matches.push(sandbox)
      }
    } catch (error) {
      if (error instanceof WorkspaceTransferUnsafeError) throw error
      throw new WorkspaceTransferUnsafeError(
        'vercel-workspace: previous-fence resource discovery was not complete (' + detail(error) + ')',
      )
    }

    for (const sandbox of matches) {
      signal?.throwIfAborted()
      if (await this.leases.isCurrent(previous.leaseId, previous.ownerId, previous.fencingToken!)) {
        throw new WorkspaceTransferUnsafeError('vercel-workspace: previous lease became current before orphan deletion')
      }
      if (!await this.leases.isCurrent(next.leaseId, next.ownerId, next.fencingToken)) {
        throw new WorkspaceTransferUnsafeError('vercel-workspace: replacement lease expired before orphan deletion')
      }
      await this.assertEgress(previous.projectId)
      try {
        // Delete the disposable VM only. The committed checkpoint snapshot remains authoritative.
        await sandbox.delete({ deleteOrphanSnapshots: false })
      } catch (error) {
        throw new WorkspaceTransferUnsafeError(
          'vercel-workspace: previous-fence sandbox cleanup was not confirmed for ' +
          sandbox.name + ' (' + detail(error) + ')',
        )
      }
    }
  }

  async recover(input: RecoverWorkspaceSessionInput): Promise<void> {
    const previous = input.previous
    if (!previous || previous.provider !== this.name || !previous.leaseId ||
        !Number.isSafeInteger(previous.fencingToken) || previous.fencingToken! < 1 ||
        input.ownerId !== this.ownerId || !input.leaseId ||
        !Number.isSafeInteger(input.fencingToken) || input.fencingToken <= previous.fencingToken! ||
        typeof input.expiresAt !== 'string' || !Number.isFinite(Date.parse(input.expiresAt)) ||
        new Date(Date.parse(input.expiresAt)).toISOString() !== input.expiresAt ||
        Date.parse(input.expiresAt) <= this.now() ||
        Date.parse(input.expiresAt) - this.now() > this.snapshotExpirationMs) {
      throw new TypeError('vercel-workspace: invalid workspace recovery scope')
    }
    input.signal?.throwIfAborted()
    if (['closing', 'closed', 'failed'].includes(previous.state)) {
      throw new Error('vercel-workspace: terminal or closing sessions cannot be recovered')
    }
    const stored = await this.sessions.getSession(previous.workspaceId)
    if (!stored || stored.workspaceId !== previous.workspaceId || stored.projectId !== previous.projectId ||
        stored.taskId !== previous.taskId || stored.sessionId !== previous.sessionId ||
        stored.provider !== previous.provider || stored.ownerId !== previous.ownerId ||
        stored.leaseId !== previous.leaseId || stored.fencingToken !== previous.fencingToken ||
        stored.state !== previous.state) {
      throw new Error('vercel-workspace: recovery request does not match the current durable session record')
    }
    if (await this.leases.isCurrent(previous.leaseId, previous.ownerId, previous.fencingToken!)) {
      throw new Error('vercel-workspace: prior workspace lease is still current')
    }
    if (!await this.leases.isCurrent(input.leaseId, input.ownerId, input.fencingToken)) {
      throw new Error('vercel-workspace: recovery lease fencing token is stale')
    }
    const target: WorkspaceSession = {
      ...previous,
      ownerId: input.ownerId,
      leaseId: input.leaseId,
      fencingToken: input.fencingToken,
      state: 'ready',
      expiresAt: input.expiresAt,
    }
    if (!this.snapshots || !this.checkpoints) {
      throw new Error('vercel-workspace: durable snapshot and checkpoint stores are required for recovery')
    }
    const checkpoint = await this.checkpoints.getCheckpoint(previous.workspaceId)
    if (!checkpoint || checkpoint.workspaceId !== previous.workspaceId ||
        checkpoint.projectId !== previous.projectId || checkpoint.taskId !== previous.taskId ||
        checkpoint.sessionId !== previous.sessionId || checkpoint.expiresAt !== previous.expiresAt ||
        !Number.isSafeInteger(checkpoint.generation) || checkpoint.generation < 1 ||
        typeof checkpoint.snapshotId !== 'string' || !/^snap_[A-Za-z0-9_-]{1,200}$/.test(checkpoint.snapshotId) ||
        Date.parse(checkpoint.expiresAt) <= this.now()) {
      throw new Error('vercel-workspace: durable checkpoint is missing, expired, or outside the prior session scope')
    }
    const manifest = await this.snapshots.get(previous.workspaceId, checkpoint.snapshotId)
    if (!manifest || manifest.snapshotId !== checkpoint.snapshotId ||
        manifest.projectId !== previous.projectId || manifest.taskId !== previous.taskId) {
      throw new Error('vercel-workspace: recovery snapshot manifest is missing or outside the prior task scope')
    }
    validateWorkspaceSnapshotManifest(manifest, WORKSPACE_TRANSFER_HARD_LIMITS)

    // Reconcile crash-orphaned VMs from the expired fence before adopting the checkpoint.
    await this.reconcilePreviousFenceSandboxes(previous, input, input.signal)

    // Recovery proves the committed checkpoint can be restored under the new fence.
    // It never retrieves or resumes the previous named sandbox.
    const readerName = 'harness-recovery-reader-' + randomUUID()
    const tags = {
      ...scopeTags(target),
      harness_scope: snapshotReaderScopeDigest(target, checkpoint.snapshotId),
    }
    await this.assertEgress(previous.projectId)
    const sandbox = await (await this.getClient()).create({
      name: readerName,
      persistent: false,
      source: { type: 'snapshot', snapshotId: checkpoint.snapshotId },
      networkPolicy: 'deny-all',
      timeout: Math.min(this.sandboxTimeoutMs, DEFAULT_SANDBOX_TIMEOUT_MS),
      snapshotExpiration: this.snapshotExpirationMs,
      keepLastSnapshots: { count: 1, deleteEvicted: true },
      tags,
      signal: input.signal,
    })
    let validationFailure: unknown
    try {
      this.assertSnapshotReaderScope(sandbox, target, checkpoint.snapshotId, readerName)
      await this.assertEgress(previous.projectId)
      const user = assertWorkspaceUserHome(sandbox.asUser(WORKSPACE_USER))
      const root = posix.join(user.homeDir, 'workspace')
      const realRoot = await sandbox.fs.realpath(root, { signal: input.signal })
      if (realRoot !== root) {
        throw new Error('vercel-workspace: restored recovery checkpoint root escaped its dedicated home')
      }
      if (!await this.leases.isCurrent(input.leaseId, input.ownerId, input.fencingToken)) {
        throw new Error('vercel-workspace: recovery lease expired while validating the committed checkpoint')
      }
    } catch (error) {
      validationFailure = error
      throw error
    } finally {
      try {
        await sandbox.delete({ deleteOrphanSnapshots: false })
      } catch (cleanupError) {
        throw new WorkspaceTransferUnsafeError(
          'vercel-workspace: recovery checkpoint reader cleanup was not confirmed (' +
          detail(cleanupError) + (validationFailure ? '; checkpoint validation also failed: ' + detail(validationFailure) : '') + ')',
        )
      }
    }
    if (!await this.leases.isCurrent(input.leaseId, input.ownerId, input.fencingToken)) {
      throw new Error('vercel-workspace: recovery lease expired before session adoption')
    }
  }

  async create(input: CreateWorkspaceSessionInput): Promise<WorkspaceSession> {
    if (!this.snapshots || !this.checkpoints) {
      throw new Error('vercel-workspace: snapshot and checkpoint stores are required before a workspace can become ready')
    }
    if (input.provider !== this.name || input.ownerId !== this.ownerId ||
        !Number.isSafeInteger(input.ttlMs) || input.ttlMs < 1_000 || input.ttlMs > MAX_WORKSPACE_TTL_MS) {
      throw new TypeError('vercel-workspace: invalid workspace creation scope')
    }
    if (input.ttlMs > this.snapshotExpirationMs) {
      throw new RangeError('vercel-workspace: snapshot expiration must cover the requested workspace TTL')
    }
    input.signal?.throwIfAborted()
    const session = await this.sessions.getSession(input.workspaceId)
    if (!session || session.state !== 'creating' || session.provider !== this.name ||
        session.ownerId !== input.ownerId || session.projectId !== input.projectId ||
        session.taskId !== input.taskId || session.sessionId !== input.sessionId ||
        session.leaseId !== input.leaseId || session.fencingToken !== input.fencingToken) {
      throw new Error('vercel-workspace: no matching fenced creating session exists')
    }
    if (!await this.leases.isCurrent(input.leaseId, input.ownerId, input.fencingToken)) {
      throw new Error('vercel-workspace: lease fencing token is stale before remote creation')
    }
    const name = 'harness-workspace-operation-' + randomUUID()
    await this.assertEgress(input.projectId)
    const sandbox = await (await this.getClient()).create({
      name,
      persistent: false,
      networkPolicy: 'deny-all',
      timeout: Math.min(this.sandboxTimeoutMs, input.ttlMs, DEFAULT_SANDBOX_TIMEOUT_MS),
      snapshotExpiration: this.snapshotExpirationMs,
      keepLastSnapshots: { count: 1, deleteEvicted: true },
      tags: scopeTags(session),
      signal: input.signal,
    })
    let operationFailure: unknown
    try {
      this.assertEphemeralWorkspaceScope(sandbox, session, name)
      await this.assertEgress(input.projectId)
      await sandbox.update({ networkPolicy: 'deny-all' })
      await this.assertEgress(input.projectId)
      const user = assertWorkspaceUserHome(await sandbox.createUser(WORKSPACE_USER, { signal: input.signal }))
      await this.assertEgress(input.projectId)
      await user.mkDir('workspace', { signal: input.signal })
      input.signal?.throwIfAborted()
      if (!await this.leases.isCurrent(input.leaseId, input.ownerId, input.fencingToken)) {
        throw new WorkspaceTransferUnsafeError('vercel-workspace: creation lease expired before initial checkpoint')
      }
      const snapshotId = await this.stopSandbox(sandbox, input.projectId)
      const createdAt = new Date(this.now()).toISOString()
      const emptyTree: WorkspaceTreeEnumeration = { entries: [], fileCount: 0, totalBytes: 0 }
      const manifest = await createWorkspaceSnapshotManifestFromTree({
        snapshotId,
        projectId: session.projectId,
        taskId: session.taskId,
        createdAt,
        tree: emptyTree,
        limits: WORKSPACE_TRANSFER_HARD_LIMITS,
        async hashFile() {
          throw new Error('vercel-workspace: empty initial snapshot unexpectedly requested a file hash')
        },
      })
      await this.snapshots.save({
        workspaceId: input.workspaceId,
        ownerId: this.ownerId,
        leaseId: session.leaseId!,
        fencingToken: session.fencingToken!,
        manifest,
        limits: WORKSPACE_TRANSFER_HARD_LIMITS,
      })
      const checkpoint: WorkspaceCheckpoint = {
        workspaceId: session.workspaceId,
        projectId: session.projectId,
        taskId: session.taskId,
        sessionId: session.sessionId,
        snapshotId,
        generation: 1,
        createdAt,
        expiresAt: session.expiresAt,
      }
      const advanced = await this.checkpoints.advance({
        checkpoint,
        expectedGeneration: 0,
        ownerId: this.ownerId,
        leaseId: session.leaseId!,
        fencingToken: session.fencingToken!,
      })
      if (!advanced) throw new Error('vercel-workspace: initial checkpoint compare-and-set did not advance generation zero')
      if (!await this.leases.isCurrent(input.leaseId, input.ownerId, input.fencingToken)) {
        throw new WorkspaceTransferUnsafeError('vercel-workspace: creation lease expired after initial checkpoint publication')
      }
    } catch (error) {
      operationFailure = error
      throw error
    } finally {
      try {
        await sandbox.delete({ deleteOrphanSnapshots: false })
      } catch (cleanupError) {
        throw new WorkspaceTransferUnsafeError(
          'vercel-workspace: initial operation sandbox cleanup was not confirmed (' +
          detail(cleanupError) + (operationFailure ? '; creation also failed: ' + detail(operationFailure) : '') + ')',
        )
      }
    }
    return { ...session, state: 'ready' }
  }

  async issueCapability(input: {
    readonly workspaceId: string
    readonly projectId: string
    readonly fencingToken: number
    readonly taskId: string
    readonly sessionId: string
    readonly operations: readonly WorkspaceOperation[]
    readonly pathPrefixes: readonly string[]
    readonly ttlMs: number
  }): Promise<WorkspaceCapability> {
    const session = await this.assertSession(input.workspaceId, ['ready'])
    if (session.projectId !== input.projectId || session.taskId !== input.taskId ||
        session.sessionId !== input.sessionId || session.fencingToken !== input.fencingToken ||
        !Number.isSafeInteger(input.ttlMs) || input.ttlMs < 1_000 || input.ttlMs > MAX_CAPABILITY_TTL_MS ||
        !Array.isArray(input.operations) || input.operations.length === 0 ||
        !Array.isArray(input.pathPrefixes) || input.pathPrefixes.length > 128) {
      throw new TypeError('vercel-workspace: invalid capability scope')
    }
    const allowed = new Set<WorkspaceOperation>(['list', 'read', 'write', 'execute', 'collect'])
    if (input.operations.some((operation) => !allowed.has(operation)) ||
        new Set(input.operations).size !== input.operations.length ||
        input.pathPrefixes.some((path) => path !== '' && !canonicalRelativePath(path)) ||
        new Set(input.pathPrefixes).size !== input.pathPrefixes.length) {
      throw new TypeError('vercel-workspace: invalid capability operations or paths')
    }
    const expiresAtMs = this.now() + input.ttlMs
    const sessionExpiry = Date.parse(session.expiresAt)
    if (!Number.isSafeInteger(expiresAtMs) || !Number.isFinite(sessionExpiry) || expiresAtMs > sessionExpiry) {
      throw new RangeError('vercel-workspace: capability expiry exceeds session expiry')
    }
    return {
      token: randomBytes(32).toString('base64url'),
      capabilityId: randomUUID(),
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      workspaceId: session.workspaceId,
      fencingToken: input.fencingToken,
      operations: [...input.operations],
      pathPrefixes: [...input.pathPrefixes],
      expiresAt: new Date(expiresAtMs).toISOString(),
    }
  }

  /** List bounded workspace metadata under a task-scoped list capability. */
  async enumerateWorkspace(
    workspaceId: string,
    capability: WorkspaceCapability,
    limits: WorkspaceTransferLimits,
    signal?: AbortSignal,
  ): Promise<WorkspaceTreeEnumeration> {
    validateWorkspaceTransferLimits(limits)
    return this.withTransferLock(workspaceId, () =>
      this.enumerateWorkspaceLocked(workspaceId, capability, limits, signal))
  }

  private async enumerateWorkspaceLocked(
    workspaceId: string,
    capability: WorkspaceCapability,
    limits: WorkspaceTransferLimits,
    signal?: AbortSignal,
  ): Promise<WorkspaceTreeEnumeration> {
    validateWorkspaceTransferLimits(limits)
    const session = await this.assertSession(workspaceId, ['transferring'])
    if (!capability || capability.workspaceId !== workspaceId || capability.projectId !== session.projectId ||
        capability.taskId !== session.taskId || capability.sessionId !== session.sessionId ||
        capability.fencingToken !== session.fencingToken || !capability.operations.includes('list') ||
        !Number.isFinite(Date.parse(capability.expiresAt)) || Date.parse(capability.expiresAt) <= this.now()) {
      throw new Error('vercel-workspace: list capability or workspace scope is invalid')
    }
    const allowed = await this.sessions.authorizeCapability({
      token: capability.token,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      workspaceId,
      operation: 'list',
      path: '',
      now: this.now(),
    })
    if (!allowed) throw new Error('vercel-workspace: workspace list capability denied')
    signal?.throwIfAborted()
    const sandbox = await this.restoreCheckpointSandbox(session, signal)
    try {
      const user = assertWorkspaceUserHome(sandbox.asUser(WORKSPACE_USER))
      const root = posix.join(user.homeDir, 'workspace')
      const realRoot = await sandbox.fs.realpath(root, { signal })
      if (realRoot !== root) throw new Error('vercel-workspace: workspace root resolves outside its dedicated home')
      const command = await user.runCommand({
        cmd: 'find',
        args: ['-P', 'workspace', '-mindepth', '1', '-printf', '%y\\0%s\\0%#m\\0%n\\0%P\\0'],
        cwd: user.homeDir,
        timeoutMs: MAX_SESSION_COMMAND_TIMEOUT_MS,
        signal,
        detached: true,
      })
      let wait: Promise<{ exitCode: number | null }> | undefined
      try {
        wait = command.wait({ signal })
        const output = (async function* () {
          let stderrBytes = 0
          for await (const log of command.logs({ signal })) {
            signal?.throwIfAborted()
            if (log.stream === 'stdout') {
              yield log.data
            } else {
              stderrBytes += Buffer.byteLength(log.data, 'utf8')
              if (stderrBytes > MAX_WORKSPACE_FIND_STDERR_BYTES) {
                throw new RangeError('vercel-workspace: remote enumeration stderr exceeds its limit')
              }
            }
          }
        })()
        const result = await enumerateWorkspaceTreeFromFindOutput(output, limits, signal)
        const completed = await wait
        if (completed.exitCode !== 0) {
          throw new Error('vercel-workspace: remote workspace enumeration command failed')
        }
        return result
      } catch (error) {
        try { await command.kill('SIGTERM') } catch { /* command may have exited already */ }
        if (wait) {
          try { await wait } catch { /* preserve the enumeration failure */ }
        }
        throw error
      }
    } finally {
      try { await sandbox.delete({ deleteOrphanSnapshots: false }) }
      catch (error) {
        throw new WorkspaceTransferUnsafeError(
          'vercel-workspace: workspace enumeration sandbox cleanup was not confirmed (' + detail(error) + ')',
        )
      }
    }
  }

  /**
   * Create a content-hashed snapshot under a collect capability. Enumeration
   * and each per-file hash are independently fenced and capability checked.
   */

  /**
   * Import a complete validated file tree into an empty checkpoint. All writes
   * happen in a disposable restore; the new snapshot becomes visible only after
   * its manifest is verified and the checkpoint generation CAS succeeds.
   */
  async uploadSnapshot(input: WorkspaceTransferScope & {
    readonly manifest: WorkspaceSnapshotManifest
    readonly files: AsyncIterable<WorkspaceTransferFile>
    readonly limits: WorkspaceTransferLimits
    readonly signal?: AbortSignal
  }): Promise<void> {
    if (!this.snapshots || !this.checkpoints) throw new Error('vercel-workspace: snapshot and checkpoint stores are required for upload')
    validateWorkspaceTransferLimits(input.limits)
    validateWorkspaceSnapshotManifest(input.manifest, input.limits)
    return this.withTransferLock(input.workspaceId, () => this.uploadSnapshotLocked(input))
  }

  private async uploadSnapshotLocked(input: WorkspaceTransferScope & {
    readonly manifest: WorkspaceSnapshotManifest
    readonly files: AsyncIterable<WorkspaceTransferFile>
    readonly limits: WorkspaceTransferLimits
    readonly signal?: AbortSignal
  }): Promise<void> {
    if (!this.snapshots || !this.checkpoints) throw new Error('vercel-workspace: snapshot and checkpoint stores are required for upload')
    const session = await this.assertSession(input.workspaceId, ['transferring'])
    const capability = input.capability
    if (!capability || input.projectId !== session.projectId || input.taskId !== session.taskId ||
        input.sessionId !== session.sessionId || input.fencingToken !== session.fencingToken ||
        capability.workspaceId !== session.workspaceId || capability.projectId !== session.projectId ||
        capability.taskId !== session.taskId || capability.sessionId !== session.sessionId ||
        capability.fencingToken !== session.fencingToken || !capability.operations.includes('write') ||
        !capability.operations.includes('list') || !capability.operations.includes('collect') ||
        input.manifest.projectId !== session.projectId || input.manifest.taskId !== session.taskId ||
        input.manifest.entries.some((entry) => !Number.isSafeInteger(entry.mode) || entry.mode! < 0 || entry.mode! > 0o777) ||
        !Number.isFinite(Date.parse(capability.expiresAt)) || Date.parse(capability.expiresAt) <= this.now()) {
      throw new Error('vercel-workspace: upload capability or manifest scope is invalid')
    }
    const authorize = async (operation: 'write' | 'list' | 'collect', path: string): Promise<void> => {
      input.signal?.throwIfAborted()
      await this.assertEgress(session.projectId)
      const current = await this.assertSession(input.workspaceId, ['transferring'])
      if (current.leaseId !== session.leaseId || current.fencingToken !== session.fencingToken ||
          current.projectId !== session.projectId || current.taskId !== session.taskId ||
          current.sessionId !== session.sessionId) throw new Error('vercel-workspace: upload fence changed')
      const allowed = await this.sessions.authorizeCapability({
        token: capability.token, projectId: session.projectId, taskId: session.taskId,
        sessionId: session.sessionId, workspaceId: session.workspaceId, operation, path, now: this.now(),
      })
      if (!allowed) throw new Error('vercel-workspace: upload ' + operation + ' capability denied')
    }
    await authorize('write', '')
    await authorize('list', '')
    await authorize('collect', '')
    const previous = await this.checkpoints.getCheckpoint(session.workspaceId)
    if (!previous || previous.workspaceId !== session.workspaceId || previous.projectId !== session.projectId ||
        previous.taskId !== session.taskId || previous.sessionId !== session.sessionId ||
        !Number.isSafeInteger(previous.generation) || previous.generation < 1) {
      throw new WorkspaceTransferUnsafeError('vercel-workspace: upload checkpoint is missing or invalid')
    }
    const previousManifest = await this.snapshots.get(session.workspaceId, previous.snapshotId)
    if (!previousManifest || previousManifest.entries.length !== 0 || previousManifest.totalBytes !== 0) {
      throw new Error('vercel-workspace: full snapshot upload is allowed only into an empty checkpoint; use change apply for existing content')
    }
    if (!input.files || typeof input.files[Symbol.asyncIterator] !== 'function') {
      throw new TypeError('vercel-workspace: upload files must be an async iterable')
    }

    const sandbox = await this.restoreCheckpointSandbox(session, input.signal)
    let operationFailure: unknown
    try {
      const user = assertWorkspaceUserHome(sandbox.asUser(WORKSPACE_USER))
      const root = posix.join(user.homeDir, 'workspace')
      if (await sandbox.fs.realpath(root, { signal: input.signal }) !== root) {
        throw new Error('vercel-workspace: upload workspace root escaped its dedicated home')
      }
      let fileIndex = 0
      const iterator = input.files[Symbol.asyncIterator]()
      try {
      for (const entry of input.manifest.entries) {
        input.signal?.throwIfAborted()
        await authorize('write', entry.path)
        if (entry.kind === 'directory') {
          const directory = posix.join(root, entry.path)
          await user.mkDir(directory, { signal: input.signal })
          if (await sandbox.fs.realpath(directory, { signal: input.signal }) !== directory) {
            throw new Error('vercel-workspace: uploaded directory resolves through a symlink')
          }
          continue
        }
        const next = await iterator.next()
        if (next.done) throw new TypeError('vercel-workspace: upload is missing a manifest file')
        const file = next.value
        if (!file || file.path !== entry.path || file.sizeBytes !== entry.sizeBytes || file.sha256 !== entry.sha256) {
          throw new TypeError('vercel-workspace: uploaded file does not match its manifest entry')
        }
        const stagingPath = 'upload-' + randomUUID() + '-' + fileIndex++
        const writer = await user.runCommand({
          cmd: 'node',
          args: ['-e', WORKSPACE_WRITE_SCRIPT, user.homeDir, stagingPath, String(file.sizeBytes),
            file.sha256, String(input.limits.maxFileBytes), String(input.limits.chunkBytes)],
          cwd: user.homeDir,
          timeoutMs: MAX_SESSION_COMMAND_TIMEOUT_MS,
          signal: input.signal,
          stdin: true,
          detached: true,
        })
        if (typeof writer.writeStdin !== 'function' || typeof writer.closeStdin !== 'function') {
          try { await writer.kill('SIGTERM') } catch { /* command may have exited */ }
          throw new TypeError('vercel-workspace: guest upload writer has no streaming stdin')
        }
        await writeWorkspaceTransferFileToStdin(file, writer as WorkspaceStdinCommand, input.limits, input.signal)
        await authorize('write', entry.path)
        const install = await user.runCommand({
          cmd: 'node',
          args: ['-e', WORKSPACE_INSTALL_SCRIPT, user.homeDir, stagingPath, entry.path,
            String(entry.sizeBytes), entry.sha256!, String(entry.mode ?? 0o600), 'create'],
          cwd: user.homeDir,
          timeoutMs: MAX_SESSION_COMMAND_TIMEOUT_MS,
          signal: input.signal,
          detached: true,
        })
        let stderrBytes = 0
        for await (const log of install.logs({ signal: input.signal })) {
          if (log.stream === 'stderr') {
            stderrBytes += Buffer.byteLength(log.data, 'utf8')
            if (stderrBytes > MAX_WORKSPACE_FIND_STDERR_BYTES) throw new RangeError('vercel-workspace: upload install stderr exceeds its limit')
          }
        }
        const installed = await install.wait({ signal: input.signal })
        if (installed.exitCode !== 0) throw new Error('vercel-workspace: staged file installation failed')
      }
      const extra = await iterator.next()
      if (!extra.done) throw new TypeError('vercel-workspace: upload contains files absent from its manifest')
      } finally {
        if (iterator.return) await iterator.return()
      }

      const find = await user.runCommand({
        cmd: 'find',
        args: ['-P', 'workspace', '-mindepth', '1', '-printf', '%y\\0%s\\0%#m\\0%n\\0%P\\0'],
        cwd: user.homeDir,
        timeoutMs: MAX_SESSION_COMMAND_TIMEOUT_MS,
        signal: input.signal,
        detached: true,
      })
      let stderrBytes = 0
      const output = (async function* () {
        for await (const log of find.logs({ signal: input.signal })) {
          if (log.stream === 'stdout') yield log.data
          else {
            stderrBytes += Buffer.byteLength(log.data, 'utf8')
            if (stderrBytes > MAX_WORKSPACE_FIND_STDERR_BYTES) throw new RangeError('vercel-workspace: upload enumeration stderr exceeds its limit')
          }
        }
      })()
      const tree = await enumerateWorkspaceTreeFromFindOutput(output, input.limits, input.signal)
      const findResult = await find.wait({ signal: input.signal })
      if (findResult.exitCode !== 0) throw new Error('vercel-workspace: uploaded workspace enumeration failed')
      const hashes = new Map<string, string>()
      for (const entry of tree.entries) {
        if (entry.kind !== 'file') continue
        await authorize('collect', entry.path)
        hashes.set(entry.path, await hashWorkspaceTransferFile(user, entry, input.limits, { signal: input.signal }))
      }
      await cleanupWorkspaceTransferStaging(user, input.signal)
      const snapshotId = await this.stopSandbox(sandbox, session.projectId)
      const manifest = await createWorkspaceSnapshotManifestFromTree({
        snapshotId, projectId: session.projectId, taskId: session.taskId,
        createdAt: new Date(this.now()).toISOString(), tree, limits: input.limits,
        async hashFile(entry) {
          const digest = hashes.get(entry.path)
          if (!digest) throw new Error('vercel-workspace: uploaded file digest is missing')
          return digest
        },
        signal: input.signal,
      })
      const expected = input.manifest.entries.map((entry) => ({
        path: entry.path, kind: entry.kind, sizeBytes: entry.sizeBytes, mode: entry.mode ?? 0,
        ...(entry.kind === 'file' ? { sha256: entry.sha256 } : {}),
      }))
      const actual = manifest.entries.map((entry) => ({
        path: entry.path, kind: entry.kind, sizeBytes: entry.sizeBytes, mode: entry.mode ?? 0,
        ...(entry.kind === 'file' ? { sha256: entry.sha256 } : {}),
      }))
      if (JSON.stringify(actual) !== JSON.stringify(expected) || manifest.totalBytes !== input.manifest.totalBytes) {
        throw new TypeError('vercel-workspace: uploaded tree does not match the validated manifest')
      }
      await authorize('collect', '')
      await this.snapshots.save({
        workspaceId: session.workspaceId, ownerId: this.ownerId, leaseId: session.leaseId!,
        fencingToken: session.fencingToken!, manifest, limits: input.limits,
      })
      const checkpoint: WorkspaceCheckpoint = {
        workspaceId: session.workspaceId, projectId: session.projectId, taskId: session.taskId,
        sessionId: session.sessionId, snapshotId, generation: previous.generation + 1,
        createdAt: manifest.createdAt, expiresAt: session.expiresAt,
      }
      if (!await this.checkpoints.advance({
        checkpoint, expectedGeneration: previous.generation, ownerId: this.ownerId,
        leaseId: session.leaseId!, fencingToken: session.fencingToken!,
      })) throw new Error('vercel-workspace: upload checkpoint compare-and-set lost its generation')
    } catch (error) {
      operationFailure = error
      throw error
    } finally {
      try {
        await sandbox.delete({ deleteOrphanSnapshots: false })
      } catch (cleanupError) {
        try {
          const latest = await this.sessions.getSession(session.workspaceId)
          if (latest && latest.leaseId === session.leaseId && latest.fencingToken === session.fencingToken &&
              ['ready', 'transferring'].includes(latest.state)) {
            await this.sessions.transitionSession({
              workspaceId: latest.workspaceId, ownerId: latest.ownerId, leaseId: latest.leaseId!,
              fencingToken: latest.fencingToken!, expectedState: latest.state, nextState: 'unknown',
            })
          }
        } catch { /* preserve the cleanup failure; the session remains conservatively unsafe */ }
        throw new WorkspaceTransferUnsafeError('vercel-workspace: upload sandbox cleanup was not confirmed (' +
          detail(cleanupError) + (operationFailure ? '; upload also failed: ' + detail(operationFailure) : '') + ')')
      }
    }
  }


  /**
   * Applies a complete change set to a disposable checkpoint restore. The
   * durable checkpoint changes only after every base hash, uploaded byte,
   * resulting file, and new immutable snapshot has been verified.
   */
  async applyChanges(input: WorkspaceApplyRequest & { readonly signal?: AbortSignal }): Promise<WorkspaceApplyResult> {
    if (!this.snapshots || !this.checkpoints) throw new Error('vercel-workspace: snapshot and checkpoint stores are required for apply')
    validateWorkspaceTransferLimits(input.limits)
    if (!Array.isArray(input.changes) || input.changes.length > input.limits.maxEntries ||
        !input.files || typeof input.files[Symbol.asyncIterator] !== 'function') {
      return { applied: false, reason: 'invalid-manifest' }
    }
    const session = await this.assertSession(input.scope.workspaceId, ['ready'])
    const scope = input.scope
    const capability = scope.capability
    if (!capability || scope.projectId !== session.projectId || scope.taskId !== session.taskId ||
        scope.sessionId !== session.sessionId || scope.fencingToken !== session.fencingToken ||
        capability.workspaceId !== session.workspaceId || capability.projectId !== session.projectId ||
        capability.taskId !== session.taskId || capability.sessionId !== session.sessionId ||
        capability.fencingToken !== session.fencingToken || !capability.operations.includes('write') ||
        !capability.operations.includes('list') || !capability.operations.includes('collect') ||
        !Number.isFinite(Date.parse(capability.expiresAt)) || Date.parse(capability.expiresAt) <= this.now()) {
      return { applied: false, reason: 'unauthorized' }
    }
    const checkpoint = await this.checkpoints.getCheckpoint(session.workspaceId)
    if (!checkpoint || checkpoint.snapshotId !== input.snapshotId || checkpoint.projectId !== session.projectId ||
        checkpoint.taskId !== session.taskId || checkpoint.sessionId !== session.sessionId) {
      return { applied: false, reason: 'conflict' }
    }
    const base = await this.snapshots.get(session.workspaceId, input.snapshotId)
    if (!base || base.snapshotId !== input.snapshotId || base.projectId !== session.projectId ||
        base.taskId !== session.taskId) return { applied: false, reason: 'invalid-manifest' }
    validateWorkspaceSnapshotManifest(base, input.limits)

    const baseEntries = new Map(base.entries.map((entry) => [entry.path, entry]))
    const basePaths = base.entries.map((entry) => entry.path)
    const baseDirectories = new Map<string, number | undefined>(base.entries
      .filter((entry): entry is Extract<WorkspaceSnapshotManifest['entries'][number], { readonly kind: 'directory' }> => entry.kind === 'directory')
      .map((entry) => [entry.path, entry.mode] as const))
    const expectedFiles = new Map<string, { sizeBytes: number; sha256: string; mode: number }>()
    for (const entry of base.entries) {
      if (entry.kind === 'file') expectedFiles.set(entry.path, {
        sizeBytes: entry.sizeBytes, sha256: entry.sha256, mode: entry.mode ?? 0o644,
      })
    }
    let previousPath: string | undefined
    let uploadBytes = 0
    for (const change of input.changes) {
      if (!change || !isWorkspaceTransferPathAllowed(change.path) ||
          (previousPath !== undefined && previousPath >= change.path)) {
        return { applied: false, reason: 'invalid-manifest' }
      }
      previousPath = change.path
      const prior = baseEntries.get(change.path)
      if (change.operation === 'create') {
        if (prior || hasSortedPathDescendant(basePaths, change.path) || !/^[a-f0-9]{64}$/.test(change.resultSha256) ||
            !Number.isSafeInteger(change.sizeBytes) || change.sizeBytes < 0 || change.sizeBytes > input.limits.maxFileBytes) {
          return { applied: false, reason: prior ? 'conflict' : 'invalid-manifest', paths: [change.path] }
        }
        expectedFiles.set(change.path, { sizeBytes: change.sizeBytes, sha256: change.resultSha256, mode: 0o644 })
        uploadBytes += change.sizeBytes
      } else if (change.operation === 'modify') {
        if (!prior || prior.kind !== 'file' || prior.sha256 !== change.baseSha256) {
          return { applied: false, reason: 'conflict', paths: [change.path] }
        }
        if (!/^[a-f0-9]{64}$/.test(change.resultSha256) ||
            !Number.isSafeInteger(change.sizeBytes) || change.sizeBytes < 0 || change.sizeBytes > input.limits.maxFileBytes) {
          return { applied: false, reason: 'invalid-manifest', paths: [change.path] }
        }
        expectedFiles.set(change.path, { sizeBytes: change.sizeBytes, sha256: change.resultSha256, mode: prior.mode ?? 0o644 })
        uploadBytes += change.sizeBytes
      } else if (change.operation === 'delete') {
        if (!prior || prior.kind !== 'file' || prior.sha256 !== change.baseSha256 || change.sizeBytes !== 0) {
          return { applied: false, reason: 'conflict', paths: [change.path] }
        }
        expectedFiles.delete(change.path)
      } else {
        return { applied: false, reason: 'invalid-manifest' }
      }
    }
    if (!Number.isSafeInteger(uploadBytes) || uploadBytes > input.limits.maxTotalBytes ||
        expectedFiles.size > input.limits.maxFiles) return { applied: false, reason: 'limit-exceeded' }
    const foldedPaths = new Map<string, string>()
    for (const path of expectedFiles.keys()) {
      const folded = path.toLocaleLowerCase('en-US')
      const priorSpelling = foldedPaths.get(folded)
      if (priorSpelling !== undefined && priorSpelling !== path) return { applied: false, reason: 'invalid-manifest', paths: [priorSpelling, path] }
      foldedPaths.set(folded, path)
      const parts = path.split('/')
      for (let i = 1; i < parts.length; i += 1) {
        const parent = parts.slice(0, i).join('/')
        if (expectedFiles.has(parent) || baseEntries.get(parent)?.kind === 'file') return { applied: false, reason: 'invalid-manifest', paths: [parent, path] }
      }
    }

    return this.withTransferLock(session.workspaceId, async () => {
      const active = await this.assertSession(session.workspaceId, ['transferring'])
      const latestCheckpoint = await this.checkpoints!.getCheckpoint(active.workspaceId)
      if (!latestCheckpoint || latestCheckpoint.generation !== checkpoint.generation ||
          latestCheckpoint.snapshotId !== checkpoint.snapshotId) {
        return { applied: false, reason: 'conflict' }
      }
      const authorize = async (operation: 'write' | 'list' | 'collect', path: string): Promise<void> => {
        input.signal?.throwIfAborted()
        await this.assertEgress(active.projectId)
        const current = await this.assertSession(active.workspaceId, ['transferring'])
        if (current.leaseId !== active.leaseId || current.fencingToken !== active.fencingToken) {
          throw new Error('vercel-workspace: apply fence changed')
        }
        const allowed = await this.sessions.authorizeCapability({
          token: capability.token, projectId: active.projectId, taskId: active.taskId,
          sessionId: active.sessionId, workspaceId: active.workspaceId, operation, path, now: this.now(),
        })
        if (!allowed) throw new Error('vercel-workspace: apply ' + operation + ' capability denied')
      }
      await authorize('list', '')
      await authorize('collect', '')
      const sandbox = await this.restoreCheckpointSandbox(active, input.signal)
      let operationFailure: unknown
      try {
        const user = assertWorkspaceUserHome(sandbox.asUser(WORKSPACE_USER))
        const find = await user.runCommand({
          cmd: 'find',
          args: ['-P', 'workspace', '-mindepth', '1', '-printf', '%y\\0%s\\0%#m\\0%n\\0%P\\0'],
          cwd: user.homeDir, timeoutMs: MAX_SESSION_COMMAND_TIMEOUT_MS, signal: input.signal, detached: true,
        })
        let stderrBytes = 0
        const output = (async function* () {
          for await (const log of find.logs({ signal: input.signal })) {
            if (log.stream === 'stdout') yield log.data
            else {
              stderrBytes += Buffer.byteLength(log.data, 'utf8')
              if (stderrBytes > MAX_WORKSPACE_FIND_STDERR_BYTES) throw new RangeError('vercel-workspace: apply enumeration stderr exceeds its limit')
            }
          }
        })()
        const tree = await enumerateWorkspaceTreeFromFindOutput(output, input.limits, input.signal)
        const findResult = await find.wait({ signal: input.signal })
        if (findResult.exitCode !== 0) throw new Error('vercel-workspace: apply base enumeration failed')
        const currentEntries = new Map(tree.entries.map((entry) => [entry.path, entry]))
        const currentDirectories = new Map<string, number>(tree.entries
          .filter((entry): entry is Extract<WorkspaceTreeEntry, { readonly kind: 'directory' }> => entry.kind === 'directory')
          .map((entry) => [entry.path, entry.mode] as const))
        if (currentDirectories.size !== baseDirectories.size) {
          return { applied: false, reason: 'conflict', paths: [...new Set([...baseDirectories.keys(), ...currentDirectories.keys()])] }
        }
        const expectedDirectories = new Map<string, number>()
        for (const [path, mode] of baseDirectories) {
          const currentMode = currentDirectories.get(path)
          if (currentMode === undefined || (mode !== undefined && currentMode !== mode)) {
            return { applied: false, reason: 'conflict', paths: [path] }
          }
          expectedDirectories.set(path, mode ?? currentMode)
        }
        for (const change of input.changes) {
          if (change.operation !== 'create') continue
          const parts = change.path.split('/')
          for (let index = 1; index < parts.length; index += 1) {
            const parent = parts.slice(0, index).join('/')
            if (!expectedDirectories.has(parent)) expectedDirectories.set(parent, 0o755)
          }
        }
        for (const [path] of currentDirectories) {
          if (!baseDirectories.has(path)) return { applied: false, reason: 'conflict', paths: [path] }
        }
        for (const [path, expected] of expectedFiles) {
          const prior = baseEntries.get(path)
          const current = currentEntries.get(path)
          if (prior?.kind === 'file' && prior.mode === undefined && current?.kind === 'file') {
            expected.mode = current.mode
          }
        }
        const conflicts: string[] = []
        for (const change of input.changes) {
          await authorize('write', change.path)
          const current = currentEntries.get(change.path)
          if (change.operation === 'create') {
            if (current || baseEntries.get(change.path)) conflicts.push(change.path)
          } else {
            await authorize('collect', change.path)
            const prior = baseEntries.get(change.path)
            if (!current || current.kind !== 'file' || !prior || prior.kind !== 'file' ||
                current.sizeBytes !== prior.sizeBytes ||
                (prior.mode !== undefined && current.mode !== prior.mode) ||
                await hashWorkspaceTransferFile(user, current, input.limits, { signal: input.signal }) !== change.baseSha256) {
              conflicts.push(change.path)
            } else if (prior.mode === undefined) {
              const expected = expectedFiles.get(change.path)
              if (expected) expected.mode = current.mode
            }
          }
        }
        if (conflicts.length) return { applied: false, reason: 'conflict', paths: conflicts }

        const iterator = input.files[Symbol.asyncIterator]()
        try {
          for (const change of input.changes) {
            input.signal?.throwIfAborted()
            await authorize('write', change.path)
            if (change.operation === 'delete') {
              const remove = await user.runCommand({
                cmd: 'node',
                args: ['-e', WORKSPACE_DELETE_SCRIPT, user.homeDir, change.path, change.baseSha256],
                cwd: user.homeDir, timeoutMs: MAX_SESSION_COMMAND_TIMEOUT_MS, signal: input.signal, detached: true,
              })
              let removeStderr = 0
              for await (const log of remove.logs({ signal: input.signal })) {
                if (log.stream === 'stderr') {
                  removeStderr += Buffer.byteLength(log.data, 'utf8')
                  if (removeStderr > MAX_WORKSPACE_FIND_STDERR_BYTES) throw new RangeError('vercel-workspace: apply delete stderr exceeds its limit')
                }
              }
              if ((await remove.wait({ signal: input.signal })).exitCode !== 0) {
                throw new WorkspaceTransferUnsafeError('vercel-workspace: conflict-safe delete failed inside the disposable apply sandbox')
              }
              continue
            }
            const next = await iterator.next()
            if (next.done) throw new TypeError('vercel-workspace: apply is missing an uploaded file')
            const file = next.value
            if (!file || file.path !== change.path || file.sizeBytes !== change.sizeBytes ||
                file.sha256 !== change.resultSha256) throw new TypeError('vercel-workspace: apply file does not match its change')
            const stagingPath = 'apply-' + randomUUID()
            const writer = await user.runCommand({
              cmd: 'node',
              args: ['-e', WORKSPACE_WRITE_SCRIPT, user.homeDir, stagingPath, String(file.sizeBytes),
                file.sha256, String(input.limits.maxFileBytes), String(input.limits.chunkBytes)],
              cwd: user.homeDir, timeoutMs: MAX_SESSION_COMMAND_TIMEOUT_MS, signal: input.signal,
              stdin: true, detached: true,
            })
            if (typeof writer.writeStdin !== 'function' || typeof writer.closeStdin !== 'function') {
              try { await writer.kill('SIGTERM') } catch { /* command may have exited */ }
              throw new TypeError('vercel-workspace: apply staging writer has no streaming stdin')
            }
            await writeWorkspaceTransferFileToStdin(file, writer as WorkspaceStdinCommand, input.limits, input.signal)
            const prior = baseEntries.get(change.path)
            const install = await user.runCommand({
              cmd: 'node',
              args: ['-e', WORKSPACE_INSTALL_SCRIPT, user.homeDir, stagingPath, change.path,
                String(change.sizeBytes), change.resultSha256, String(prior?.mode ?? currentEntries.get(change.path)?.mode ?? 0o644),
                change.operation, change.operation === 'modify' ? change.baseSha256 : '-'],
              cwd: user.homeDir, timeoutMs: MAX_SESSION_COMMAND_TIMEOUT_MS, signal: input.signal, detached: true,
            })
            let installStderr = 0
            for await (const log of install.logs({ signal: input.signal })) {
              if (log.stream === 'stderr') {
                installStderr += Buffer.byteLength(log.data, 'utf8')
                if (installStderr > MAX_WORKSPACE_FIND_STDERR_BYTES) throw new RangeError('vercel-workspace: apply install stderr exceeds its limit')
              }
            }
            if ((await install.wait({ signal: input.signal })).exitCode !== 0) {
              throw new WorkspaceTransferUnsafeError('vercel-workspace: conflict-safe install failed inside the disposable apply sandbox')
            }
          }
          const extra = await iterator.next()
          if (!extra.done) throw new TypeError('vercel-workspace: apply contains files absent from its change set')
        } finally {
          if (iterator.return) await iterator.return()
        }

        const finalFind = await user.runCommand({
          cmd: 'find',
          args: ['-P', 'workspace', '-mindepth', '1', '-printf', '%y\\0%s\\0%#m\\0%n\\0%P\\0'],
          cwd: user.homeDir, timeoutMs: MAX_SESSION_COMMAND_TIMEOUT_MS, signal: input.signal, detached: true,
        })
        let finalStderr = 0
        const finalOutput = (async function* () {
          for await (const log of finalFind.logs({ signal: input.signal })) {
            if (log.stream === 'stdout') yield log.data
            else {
              finalStderr += Buffer.byteLength(log.data, 'utf8')
              if (finalStderr > MAX_WORKSPACE_FIND_STDERR_BYTES) throw new RangeError('vercel-workspace: final apply enumeration stderr exceeds its limit')
            }
          }
        })()
        const finalTree = await enumerateWorkspaceTreeFromFindOutput(finalOutput, input.limits, input.signal)
        if ((await finalFind.wait({ signal: input.signal })).exitCode !== 0) throw new Error('vercel-workspace: final apply enumeration failed')
        const actualFiles = finalTree.entries.filter((entry) => entry.kind === 'file')
        if (actualFiles.length !== expectedFiles.size) throw new TypeError('vercel-workspace: final apply file set differs from the requested changes')
        const actualDirectories = new Map(finalTree.entries
          .filter((entry): entry is Extract<WorkspaceTreeEntry, { readonly kind: 'directory' }> => entry.kind === 'directory')
          .map((entry) => [entry.path, entry.mode]))
        if (actualDirectories.size !== expectedDirectories.size) {
          throw new TypeError('vercel-workspace: final apply directory set differs from the supported change set')
        }
        for (const [path, mode] of expectedDirectories) {
          if (actualDirectories.get(path) !== mode) {
            throw new TypeError('vercel-workspace: final apply directory metadata differs from the supported change set')
          }
        }
        const hashes = new Map<string, string>()
        for (const entry of actualFiles) {
          await authorize('collect', entry.path)
          const expected = expectedFiles.get(entry.path)
          if (!expected || expected.sizeBytes !== entry.sizeBytes ||
              expected.mode !== entry.mode ||
              (await hashWorkspaceTransferFile(user, entry, input.limits, { signal: input.signal })) !== expected.sha256) {
            throw new TypeError('vercel-workspace: final apply content does not match the expected file set')
          }
          hashes.set(entry.path, expected.sha256)
        }
        await cleanupWorkspaceTransferStaging(user, input.signal)
        const snapshotId = await this.stopSandbox(sandbox, active.projectId)
        const manifest = await createWorkspaceSnapshotManifestFromTree({
          snapshotId, projectId: active.projectId, taskId: active.taskId,
          createdAt: new Date(this.now()).toISOString(), tree: finalTree, limits: input.limits,
          async hashFile(entry) {
            const digest = hashes.get(entry.path)
            if (!digest) throw new Error('vercel-workspace: final apply digest is missing')
            return digest
          },
          signal: input.signal,
        })
        await authorize('collect', '')
        await this.snapshots!.save({
          workspaceId: active.workspaceId, ownerId: this.ownerId, leaseId: active.leaseId!,
          fencingToken: active.fencingToken!, manifest, limits: input.limits,
        })
        const nextCheckpoint: WorkspaceCheckpoint = {
          workspaceId: active.workspaceId, projectId: active.projectId, taskId: active.taskId,
          sessionId: active.sessionId, snapshotId, generation: checkpoint.generation + 1,
          createdAt: manifest.createdAt, expiresAt: active.expiresAt,
        }
        if (!await this.checkpoints!.advance({
          checkpoint: nextCheckpoint, expectedGeneration: checkpoint.generation,
          ownerId: this.ownerId, leaseId: active.leaseId!, fencingToken: active.fencingToken!,
        })) throw new Error('vercel-workspace: apply checkpoint compare-and-set lost its generation')
        return { applied: true, appliedPaths: input.changes.map((change) => change.path) }
      } catch (error) {
        operationFailure = error
        throw error
      } finally {
        try { await sandbox.delete({ deleteOrphanSnapshots: false }) }
        catch (cleanupError) {
          try {
            const latest = await this.sessions.getSession(active.workspaceId)
            if (latest && latest.leaseId === active.leaseId && latest.fencingToken === active.fencingToken &&
                ['ready', 'transferring'].includes(latest.state)) {
              await this.sessions.transitionSession({
                workspaceId: latest.workspaceId, ownerId: latest.ownerId, leaseId: latest.leaseId!,
                fencingToken: latest.fencingToken!, expectedState: latest.state, nextState: 'unknown',
              })
            }
          } catch { /* preserve cleanup failure */ }
          throw new WorkspaceTransferUnsafeError('vercel-workspace: apply sandbox cleanup was not confirmed (' +
            detail(cleanupError) + (operationFailure ? '; apply also failed: ' + detail(operationFailure) : '') + ')')
        }
      }
    })
  }

  async collectChanges(input: WorkspaceTransferScope & {
    readonly snapshotId: string
    readonly limits: WorkspaceTransferLimits
    readonly signal?: AbortSignal
  }): Promise<WorkspaceChangeSet> {
    if (!this.snapshots) throw new Error('vercel-workspace: snapshot store is not configured')
    validateWorkspaceTransferLimits(input.limits)
    return this.withTransferLock(input.workspaceId, () => this.collectChangesLocked(input))
  }

  private async collectChangesLocked(input: WorkspaceTransferScope & {
    readonly snapshotId: string
    readonly limits: WorkspaceTransferLimits
    readonly signal?: AbortSignal
  }): Promise<WorkspaceChangeSet> {
    if (!this.snapshots) throw new Error('vercel-workspace: snapshot store is not configured')
    validateWorkspaceTransferLimits(input.limits)
    const session = await this.assertSession(input.workspaceId, ['transferring'])
    const capability = input.capability
    if (!capability || input.projectId !== session.projectId || input.taskId !== session.taskId ||
        input.sessionId !== session.sessionId || input.fencingToken !== session.fencingToken ||
        capability.workspaceId !== input.workspaceId || capability.projectId !== session.projectId ||
        capability.taskId !== session.taskId || capability.sessionId !== session.sessionId ||
        capability.fencingToken !== session.fencingToken || !capability.operations.includes('list') ||
        !capability.operations.includes('collect') || !Number.isFinite(Date.parse(capability.expiresAt)) ||
        Date.parse(capability.expiresAt) <= this.now()) {
      throw new Error('vercel-workspace: change collection capability or workspace scope is invalid')
    }
    const base = await this.snapshots.get(input.workspaceId, input.snapshotId)
    if (!base || base.snapshotId !== input.snapshotId ||
        base.projectId !== session.projectId || base.taskId !== session.taskId) {
      throw new Error('vercel-workspace: base snapshot manifest is missing or belongs to another task')
    }
    validateWorkspaceSnapshotManifest(base, input.limits)
    const authorize = async (path: string): Promise<void> => {
      input.signal?.throwIfAborted()
      await this.assertEgress(session.projectId)
      const current = await this.assertSession(input.workspaceId, ['transferring'])
      if (current.projectId !== session.projectId || current.taskId !== session.taskId ||
          current.sessionId !== session.sessionId || current.fencingToken !== session.fencingToken) {
        throw new Error('vercel-workspace: workspace fence changed during change collection')
      }
      const allowed = await this.sessions.authorizeCapability({
        token: capability.token,
        projectId: session.projectId,
        taskId: session.taskId,
        sessionId: session.sessionId,
        workspaceId: input.workspaceId,
        operation: 'collect',
        path,
        now: this.now(),
      })
      if (!allowed) throw new Error('vercel-workspace: workspace collect capability denied')
    }
    await authorize('')
    const tree = await this.enumerateWorkspaceLocked(input.workspaceId, capability, input.limits, input.signal)
    const baseFiles = new Map(base.entries
      .filter((entry): entry is Extract<WorkspaceSnapshotManifest['entries'][number], { readonly kind: 'file' }> => entry.kind === 'file')
      .map((entry) => [entry.path, entry]))
    const baseDirectories = new Map<string, number | undefined>(base.entries
      .filter((entry): entry is Extract<WorkspaceSnapshotManifest['entries'][number], { readonly kind: 'directory' }> => entry.kind === 'directory')
      .map((entry) => [entry.path, entry.mode] as const))
    const currentDirectories = new Map<string, number>(tree.entries
      .filter((entry): entry is Extract<WorkspaceTreeEntry, { readonly kind: 'directory' }> => entry.kind === 'directory')
      .map((entry) => [entry.path, entry.mode] as const))
    for (const [path, mode] of baseDirectories) {
      const currentMode = currentDirectories.get(path)
      if (currentMode === undefined || (mode !== undefined && currentMode !== mode)) {
        throw new TypeError('vercel-workspace: directory removals and mode changes are not supported by incremental transfer')
      }
    }
    const createdFiles = tree.entries
      .filter((entry): entry is Extract<WorkspaceTreeEntry, { readonly kind: 'file' }> => entry.kind === 'file')
      .filter((entry) => !baseFiles.has(entry.path))
      .map((entry) => entry.path)
    for (const [path, mode] of currentDirectories) {
      if (baseDirectories.has(path)) continue
      if (mode !== 0o755 || !hasSortedPathDescendant(createdFiles, path)) {
        throw new TypeError('vercel-workspace: empty directory creation or non-default directory modes are not supported by incremental transfer')
      }
    }
    await authorize('')
    const active = await this.assertSession(input.workspaceId, ['transferring'])
    const sandbox = await this.restoreCheckpointSandbox(active, input.signal)
    const currentFiles = new Map<string, { readonly sizeBytes: number; readonly sha256: string }>()
    try {
      const user = assertWorkspaceUserHome(sandbox.asUser(WORKSPACE_USER))
      for (const entry of tree.entries) {
        input.signal?.throwIfAborted()
        if (entry.kind !== 'file') continue
        await authorize(entry.path)
        currentFiles.set(entry.path, {
          sizeBytes: entry.sizeBytes,
          sha256: await hashWorkspaceTransferFile(user, entry, input.limits, { signal: input.signal }),
        })
      }
      await authorize('')
    } finally {
      try { await sandbox.delete({ deleteOrphanSnapshots: false }) }
      catch (error) { throw new WorkspaceTransferUnsafeError(`vercel-workspace: change collection sandbox cleanup was not confirmed (${detail(error)})`) }
    }
    const changes: WorkspaceChange[] = []
    let totalBytes = 0
    for (const [path, current] of currentFiles) {
      const previous = baseFiles.get(path)
      if (!previous) {
        changes.push({ path, operation: 'create', resultSha256: current.sha256, sizeBytes: current.sizeBytes })
        totalBytes += current.sizeBytes
      } else if (previous.sha256 !== current.sha256 || previous.sizeBytes !== current.sizeBytes) {
        changes.push({
          path,
          operation: 'modify',
          baseSha256: previous.sha256,
          resultSha256: current.sha256,
          sizeBytes: current.sizeBytes,
        })
        totalBytes += current.sizeBytes
      }
    }
    for (const [path, previous] of baseFiles) {
      if (!currentFiles.has(path)) {
        changes.push({ path, operation: 'delete', baseSha256: previous.sha256, sizeBytes: 0 })
      }
    }
    changes.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0)
    if (!Number.isSafeInteger(totalBytes) || totalBytes > input.limits.maxTotalBytes) {
      throw new RangeError('vercel-workspace: changed file bytes exceed the transfer quota')
    }
    return { workspaceId: input.workspaceId, snapshotId: input.snapshotId, changes, totalBytes }
  }

  async readChangeFile(input: WorkspaceTransferScope & {
    readonly snapshotId: string
    readonly path: string
    readonly maxBytes: number
    readonly chunkBytes: number
    readonly signal?: AbortSignal
  }): Promise<WorkspaceTransferFile> {
    const path = input.path
    if (!canonicalRelativePath(path) || !isWorkspaceTransferPathAllowed(path)) {
      throw new TypeError('vercel-workspace: changed file path is not allowed')
    }
    if (!Number.isSafeInteger(input.maxBytes) || input.maxBytes < 1 || input.maxBytes > 64 * 1024 * 1024 ||
        !Number.isSafeInteger(input.chunkBytes) || input.chunkBytes < 1 ||
        input.chunkBytes > 1024 * 1024 || input.chunkBytes > input.maxBytes) {
      throw new RangeError('vercel-workspace: changed file read limits are invalid')
    }
    const limits: WorkspaceTransferLimits = {
      maxFiles: 50_000,
      maxEntries: 100_000,
      maxFileBytes: 64 * 1024 * 1024,
      maxTotalBytes: 512 * 1024 * 1024,
      chunkBytes: input.chunkBytes,
    }
    validateWorkspaceTransferLimits(limits)
    const initial = await this.collectChanges({
      workspaceId: input.workspaceId,
      projectId: input.projectId,
      taskId: input.taskId,
      sessionId: input.sessionId,
      capability: input.capability,
      fencingToken: input.fencingToken,
      snapshotId: input.snapshotId,
      limits,
      signal: input.signal,
    })
    const change = initial.changes.find((candidate) => candidate.path === path)
    if (!change || change.operation === 'delete' || change.sizeBytes > input.maxBytes) {
      throw new Error('vercel-workspace: changed file is missing, deleted, or exceeds the requested byte limit')
    }
    const snapshotFile = {
      path,
      sizeBytes: change.sizeBytes,
      sha256: change.resultSha256,
    }
    const provider = this
    async function* readChunks(): AsyncGenerator<WorkspaceTransferChunk> {
      yield* provider.withTransferLockStream(input.workspaceId, async function* () {
        const current = await provider.collectChangesLocked({
          workspaceId: input.workspaceId,
          projectId: input.projectId,
          taskId: input.taskId,
          sessionId: input.sessionId,
          capability: input.capability,
          fencingToken: input.fencingToken,
          snapshotId: input.snapshotId,
          limits,
          signal: input.signal,
        })
        const verified = current.changes.find((candidate) => candidate.path === path)
        if (!verified || verified.operation === 'delete' ||
            verified.resultSha256 !== snapshotFile.sha256 || verified.sizeBytes !== snapshotFile.sizeBytes) {
          throw new Error('vercel-workspace: changed file no longer matches its collected metadata')
        }
        const session = await provider.assertSession(input.workspaceId, ['transferring'])
        const authorize = async (): Promise<void> => {
          input.signal?.throwIfAborted()
          await provider.assertEgress(session.projectId)
          const active = await provider.assertSession(input.workspaceId, ['transferring'])
          if (active.projectId !== session.projectId || active.taskId !== session.taskId ||
              active.sessionId !== session.sessionId || active.fencingToken !== session.fencingToken) {
            throw new Error('vercel-workspace: workspace fence changed during changed-file read')
          }
          const allowed = await provider.sessions.authorizeCapability({
            token: input.capability.token,
            projectId: session.projectId,
            taskId: session.taskId,
            sessionId: session.sessionId,
            workspaceId: input.workspaceId,
            operation: 'collect',
            path,
            now: provider.now(),
          })
          if (!allowed) throw new Error('vercel-workspace: workspace collect capability denied')
        }
        await authorize()
        const sandbox = await provider.restoreCheckpointSandbox(session, input.signal)
        try {
          const user = assertWorkspaceUserHome(sandbox.asUser(WORKSPACE_USER))
          const file = createWorkspaceTransferReadFile(user, snapshotFile, limits, { signal: input.signal })
          for await (const chunk of file.chunks) {
            await authorize()
            yield chunk
          }
        } finally {
          try { await sandbox.delete({ deleteOrphanSnapshots: false }) }
          catch (error) {
            throw new WorkspaceTransferUnsafeError(`vercel-workspace: changed-file reader cleanup was not confirmed (${detail(error)})`)
          }
        }
      })
    }
    return { ...snapshotFile, chunks: readChunks() }
  }

  async readSnapshotFile(input: WorkspaceTransferScope & {
    readonly snapshotId: string
    readonly path: string
    readonly maxBytes: number
    readonly chunkBytes: number
    readonly signal?: AbortSignal
  }): Promise<WorkspaceTransferFile> {
    if (!this.snapshots) throw new Error('vercel-workspace: snapshot store is not configured')
    if (!isWorkspaceTransferPathAllowed(input.path)) throw new TypeError('vercel-workspace: snapshot read path is not allowed')
    if (!Number.isSafeInteger(input.maxBytes) || input.maxBytes < 0 ||
        input.maxBytes > WORKSPACE_TRANSFER_HARD_LIMITS.maxFileBytes ||
        !Number.isSafeInteger(input.chunkBytes) || input.chunkBytes < 3 ||
        input.chunkBytes > WORKSPACE_TRANSFER_HARD_LIMITS.chunkBytes) {
      throw new RangeError('vercel-workspace: snapshot read limits are invalid')
    }
    const readLimits: WorkspaceTransferLimits = {
      maxFiles: 1,
      maxEntries: 1,
      maxFileBytes: Math.max(1, input.maxBytes, input.chunkBytes),
      maxTotalBytes: Math.max(1, input.maxBytes, input.chunkBytes),
      chunkBytes: input.chunkBytes,
    }
    validateWorkspaceTransferLimits(readLimits)
    const session = await this.assertSession(input.workspaceId, ['ready', 'running'])
    const capability = input.capability
    if (!capability || input.projectId !== session.projectId || input.taskId !== session.taskId ||
        input.sessionId !== session.sessionId || input.fencingToken !== session.fencingToken ||
        capability.workspaceId !== input.workspaceId || capability.projectId !== session.projectId ||
        capability.taskId !== session.taskId || capability.sessionId !== session.sessionId ||
        capability.fencingToken !== session.fencingToken || !capability.operations.includes('read')) {
      throw new Error('vercel-workspace: snapshot read capability or workspace scope is invalid')
    }
    if (typeof input.snapshotId !== 'string' || !/^snap_[A-Za-z0-9_-]{1,200}$/.test(input.snapshotId)) {
      throw new TypeError('vercel-workspace: snapshot ID is invalid')
    }
    const manifest = await this.snapshots.get(input.workspaceId, input.snapshotId)
    if (!manifest) throw new Error('vercel-workspace: snapshot manifest was not found')
    validateWorkspaceSnapshotManifest(manifest, WORKSPACE_TRANSFER_HARD_LIMITS)
    if (manifest.projectId !== session.projectId || manifest.taskId !== session.taskId ||
        manifest.snapshotId !== input.snapshotId) {
      throw new Error('vercel-workspace: snapshot manifest scope does not match the current workspace')
    }
    const entry = manifest.entries.find((candidate) => candidate.path === input.path)
    if (!entry || entry.kind !== 'file') throw new Error('vercel-workspace: snapshot file was not found')
    if (entry.sizeBytes > input.maxBytes) throw new RangeError('vercel-workspace: snapshot file exceeds the requested byte limit')

    const authorize = async (): Promise<void> => {
      input.signal?.throwIfAborted()
      await this.assertEgress(session.projectId)
      const current = await this.assertSession(input.workspaceId, ['ready', 'running'])
      if (current.projectId !== session.projectId || current.taskId !== session.taskId ||
          current.sessionId !== session.sessionId || current.fencingToken !== session.fencingToken ||
          current.leaseId !== session.leaseId) {
        throw new Error('vercel-workspace: snapshot read session fence changed')
      }
      const allowed = await this.sessions.authorizeCapability({
        token: capability.token,
        workspaceId: input.workspaceId,
        operation: 'read',
        path: input.path,
        projectId: current.projectId,
        taskId: current.taskId,
        sessionId: current.sessionId,
        now: this.now(),
      })
      if (!allowed) throw new Error('vercel-workspace: snapshot read capability expired or was revoked')
    }
    await authorize()

    const provider = this
    const chunks: AsyncIterable<WorkspaceTransferChunk> = {
      async *[Symbol.asyncIterator]() {
        await authorize()
        const current = await provider.assertSession(input.workspaceId, ['ready', 'running'])
        const client = await provider.getClient()
        const readerName = 'harness-snapshot-reader-' + randomUUID()
        const tags = {
          ...scopeTags(current),
          harness_scope: snapshotReaderScopeDigest(current, input.snapshotId),
        }
        const sandbox = await client.create({
          name: readerName,
          persistent: false,
          source: { type: 'snapshot', snapshotId: input.snapshotId },
          networkPolicy: 'deny-all',
          timeout: Math.min(provider.sandboxTimeoutMs, DEFAULT_SANDBOX_TIMEOUT_MS),
          snapshotExpiration: provider.snapshotExpirationMs,
          keepLastSnapshots: { count: 1, deleteEvicted: true },
          tags,
          signal: input.signal,
        })
        let transferFailure: unknown
        try {
          provider.assertSnapshotReaderScope(sandbox, current, input.snapshotId, readerName)
          await provider.assertEgress(current.projectId)
          const user = assertWorkspaceUserHome(sandbox.asUser(WORKSPACE_USER))
          const file = createWorkspaceTransferReadFile(user, {
            path: entry.path,
            sizeBytes: entry.sizeBytes,
            sha256: entry.sha256,
            mode: entry.mode,
          }, readLimits, { signal: input.signal })
          for await (const chunk of file.chunks) {
            await authorize()
            yield chunk
          }
          await authorize()
        } catch (error) {
          transferFailure = error
          throw error
        } finally {
          try {
            await sandbox.delete({ deleteOrphanSnapshots: false })
          } catch (cleanupError) {
            let quarantineFailure: unknown
            try {
              const latest = await provider.sessions.getSession(input.workspaceId)
              if (!latest || latest.leaseId !== session.leaseId ||
                  latest.fencingToken !== session.fencingToken) {
                throw new Error('current workspace fence changed; newer owner was not modified')
              }
              if (latest.state === 'ready' || latest.state === 'running' || latest.state === 'transferring') {
                await provider.sessions.transitionSession({
                  workspaceId: latest.workspaceId,
                  ownerId: latest.ownerId,
                  leaseId: latest.leaseId!,
                  fencingToken: latest.fencingToken!,
                  expectedState: latest.state,
                  nextState: 'unknown',
                })
              } else if (latest.state !== 'unknown' && latest.state !== 'closing' && latest.state !== 'closed') {
                throw new Error('workspace state cannot be quarantined from ' + latest.state)
              }
            } catch (error) {
              quarantineFailure = error
            }
            const transferDetail = transferFailure ? '; transfer also failed: ' + detail(transferFailure) : ''
            const quarantineDetail = quarantineFailure ? '; workspace quarantine failed: ' + detail(quarantineFailure) : ''
            throw new Error('vercel-workspace: temporary snapshot reader cleanup was not confirmed: ' +
              detail(cleanupError) + transferDetail + quarantineDetail)
          }
        }
      },
    }
    return { path: entry.path, sizeBytes: entry.sizeBytes, sha256: entry.sha256, chunks }
  }

  async createSnapshot(input: WorkspaceTransferScope & {
    readonly limits: WorkspaceTransferLimits
    readonly signal?: AbortSignal
  }): Promise<WorkspaceSnapshotManifest> {
    if (!this.snapshots) throw new Error('vercel-workspace: snapshot store is not configured')
    validateWorkspaceTransferLimits(input.limits)
    return this.withTransferLock(input.workspaceId, () => this.createSnapshotLocked(input))
  }

  private async createSnapshotLocked(input: WorkspaceTransferScope & {
    readonly limits: WorkspaceTransferLimits
    readonly signal?: AbortSignal
  }): Promise<WorkspaceSnapshotManifest> {
    if (!this.snapshots) throw new Error('vercel-workspace: snapshot store is not configured')
    validateWorkspaceTransferLimits(input.limits)
    const session = await this.assertSession(input.workspaceId, ['transferring'])
    const capability = input.capability
    if (!capability || input.projectId !== session.projectId || input.taskId !== session.taskId ||
        input.sessionId !== session.sessionId || input.fencingToken !== session.fencingToken ||
        capability.workspaceId !== input.workspaceId || capability.projectId !== session.projectId ||
        capability.taskId !== session.taskId || capability.sessionId !== session.sessionId ||
        capability.fencingToken !== session.fencingToken || !capability.operations.includes('collect') ||
        !capability.operations.includes('list') || !Number.isFinite(Date.parse(capability.expiresAt)) ||
        Date.parse(capability.expiresAt) <= this.now()) {
      throw new Error('vercel-workspace: snapshot capability or workspace scope is invalid')
    }
    const authorize = async (path: string): Promise<void> => {
      input.signal?.throwIfAborted()
      await this.assertEgress(session.projectId)
      const current = await this.assertSession(input.workspaceId, ['transferring'])
      if (current.projectId !== session.projectId || current.taskId !== session.taskId ||
          current.sessionId !== session.sessionId || current.fencingToken !== session.fencingToken) {
        throw new Error('vercel-workspace: workspace fence changed during snapshot collection')
      }
      const allowed = await this.sessions.authorizeCapability({
        token: capability.token,
        projectId: session.projectId,
        taskId: session.taskId,
        sessionId: session.sessionId,
        workspaceId: input.workspaceId,
        operation: 'collect',
        path,
        now: this.now(),
      })
      if (!allowed) throw new Error('vercel-workspace: workspace collect capability denied')
    }
    await authorize('')
    const tree = await this.enumerateWorkspaceLocked(input.workspaceId, capability, input.limits, input.signal)
    input.signal?.throwIfAborted()
    const active = await this.assertSession(input.workspaceId, ['transferring'])
    const sandbox = await this.restoreCheckpointSandbox(active, input.signal)
    try {
      const user = assertWorkspaceUserHome(sandbox.asUser(WORKSPACE_USER))
      const hashes = new Map<string, string>()
      for (const entry of tree.entries) {
        input.signal?.throwIfAborted()
        if (entry.kind !== 'file') continue
        await authorize(entry.path)
        hashes.set(entry.path, await hashWorkspaceTransferFile(user, entry, input.limits, { signal: input.signal }))
      }
      await authorize('')
      const snapshotId = await this.stopSandbox(sandbox, session.projectId)
      await authorize('')
      const manifest = await createWorkspaceSnapshotManifestFromTree({
        snapshotId,
        projectId: session.projectId,
        taskId: session.taskId,
        createdAt: new Date(this.now()).toISOString(),
        tree,
        limits: input.limits,
        async hashFile(entry) {
          const digest = hashes.get(entry.path)
          if (!digest) throw new Error('vercel-workspace: snapshot file hash is missing')
          return digest
        },
      })
      await this.snapshots.save({
        workspaceId: input.workspaceId,
        ownerId: this.ownerId,
        leaseId: session.leaseId!,
        fencingToken: session.fencingToken!,
        manifest,
        limits: input.limits,
      })
      return manifest
    } finally {
      try { await sandbox.delete({ deleteOrphanSnapshots: false }) }
      catch (cleanupError) {
        throw new WorkspaceTransferUnsafeError('vercel-workspace: snapshot collection sandbox cleanup was not confirmed (' +
          detail(cleanupError) + ')')
      }
    }
  }

  private async commitCheckpointFromSnapshot(
    session: WorkspaceSession,
    capability: WorkspaceCapability,
    snapshotId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!this.snapshots || !this.checkpoints) {
      throw new Error('vercel-workspace: snapshot and checkpoint stores are required for command completion')
    }
    const limits = WORKSPACE_TRANSFER_HARD_LIMITS
    const authorize = async (operation: 'list' | 'collect', path: string): Promise<void> => {
      signal?.throwIfAborted()
      await this.assertEgress(session.projectId)
      const current = await this.assertSession(session.workspaceId, ['running'])
      if (current.projectId !== session.projectId || current.taskId !== session.taskId ||
          current.sessionId !== session.sessionId || current.fencingToken !== session.fencingToken ||
          current.leaseId !== session.leaseId) {
        throw new Error('vercel-workspace: command checkpoint fence changed during collection')
      }
      const allowed = await this.sessions.authorizeCapability({
        token: capability.token,
        projectId: session.projectId,
        taskId: session.taskId,
        sessionId: session.sessionId,
        workspaceId: session.workspaceId,
        operation,
        path,
        now: this.now(),
      })
      if (!allowed) throw new Error('vercel-workspace: command checkpoint ' + operation + ' capability denied')
    }
    await authorize('list', '')
    await authorize('collect', '')
    const previous = await this.checkpoints.getCheckpoint(session.workspaceId)
    if (!previous || previous.workspaceId !== session.workspaceId || previous.projectId !== session.projectId ||
        previous.taskId !== session.taskId || previous.sessionId !== session.sessionId ||
        !Number.isSafeInteger(previous.generation) || previous.generation < 1) {
      throw new Error('vercel-workspace: current durable checkpoint is missing or belongs to another session')
    }
    const client = await this.getClient()
    const readerName = 'harness-checkpoint-reader-' + randomUUID()
    const tags = {
      ...scopeTags(session),
      harness_scope: snapshotReaderScopeDigest(session, snapshotId),
    }
    await this.assertEgress(session.projectId)
    const sandbox = await client.create({
      name: readerName,
      persistent: false,
      source: { type: 'snapshot', snapshotId },
      networkPolicy: 'deny-all',
      timeout: Math.min(this.sandboxTimeoutMs, DEFAULT_SANDBOX_TIMEOUT_MS),
      snapshotExpiration: this.snapshotExpirationMs,
      keepLastSnapshots: { count: 1, deleteEvicted: true },
      tags,
      signal,
    })
    let operationFailure: unknown
    try {
      this.assertSnapshotReaderScope(sandbox, session, snapshotId, readerName)
      await this.assertEgress(session.projectId)
      const user = assertWorkspaceUserHome(sandbox.asUser(WORKSPACE_USER))
      const root = posix.join(user.homeDir, 'workspace')
      const realRoot = await sandbox.fs.realpath(root, { signal })
      if (realRoot !== root) throw new Error('vercel-workspace: checkpoint reader workspace root escaped its dedicated home')
      const find = await user.runCommand({
        cmd: 'find',
        args: ['-P', 'workspace', '-mindepth', '1', '-printf', '%y\\0%s\\0%#m\\0%n\\0%P\\0'],
        cwd: user.homeDir,
        timeoutMs: MAX_SESSION_COMMAND_TIMEOUT_MS,
        signal,
        detached: true,
      })
      let wait: Promise<{ exitCode: number | null }> | undefined
      let tree: WorkspaceTreeEnumeration
      try {
        wait = find.wait({ signal })
        const output = (async function* () {
          let stderrBytes = 0
          for await (const log of find.logs({ signal })) {
            signal?.throwIfAborted()
            if (log.stream === 'stdout') yield log.data
            else {
              stderrBytes += Buffer.byteLength(log.data, 'utf8')
              if (stderrBytes > MAX_WORKSPACE_FIND_STDERR_BYTES) {
                throw new RangeError('vercel-workspace: checkpoint enumeration stderr exceeds its limit')
              }
            }
          }
        })()
        tree = await enumerateWorkspaceTreeFromFindOutput(output, limits, signal)
        const completed = await wait
        if (completed.exitCode !== 0) throw new Error('vercel-workspace: checkpoint enumeration command failed')
      } catch (error) {
        try { await find.kill('SIGTERM') } catch { /* command may have exited */ }
        if (wait) {
          try { await wait } catch { /* preserve the enumeration error */ }
        }
        throw error
      }
      const hashes = new Map<string, string>()
      for (const entry of tree.entries) {
        signal?.throwIfAborted()
        if (entry.kind !== 'file') continue
        await authorize('collect', entry.path)
        hashes.set(entry.path, await hashWorkspaceTransferFile(user, entry, limits, { signal }))
      }
      await authorize('collect', '')
      const createdAt = new Date(this.now()).toISOString()
      const manifest = await createWorkspaceSnapshotManifestFromTree({
        snapshotId,
        projectId: session.projectId,
        taskId: session.taskId,
        createdAt,
        tree,
        limits,
        async hashFile(entry) {
          const digest = hashes.get(entry.path)
          if (!digest) throw new Error('vercel-workspace: command checkpoint file hash is missing')
          return digest
        },
      })
      await this.snapshots.save({
        workspaceId: session.workspaceId,
        ownerId: this.ownerId,
        leaseId: session.leaseId!,
        fencingToken: session.fencingToken!,
        manifest,
        limits,
      })
      const checkpoint: WorkspaceCheckpoint = {
        workspaceId: session.workspaceId,
        projectId: session.projectId,
        taskId: session.taskId,
        sessionId: session.sessionId,
        snapshotId,
        generation: previous.generation + 1,
        createdAt,
        expiresAt: session.expiresAt,
      }
      const advanced = await this.checkpoints.advance({
        checkpoint,
        expectedGeneration: previous.generation,
        ownerId: this.ownerId,
        leaseId: session.leaseId!,
        fencingToken: session.fencingToken!,
      })
      if (!advanced) throw new Error('vercel-workspace: command checkpoint compare-and-set lost its generation')
    } catch (error) {
      operationFailure = error
      throw error
    } finally {
      try {
        await sandbox.delete({ deleteOrphanSnapshots: false })
      } catch (cleanupError) {
        let quarantineFailure: unknown
        try {
          const latest = await this.sessions.getSession(session.workspaceId)
          if (!latest || latest.leaseId !== session.leaseId || latest.fencingToken !== session.fencingToken) {
            throw new Error('current workspace fence changed; newer owner was not modified')
          }
          if (latest.state === 'ready' || latest.state === 'running' || latest.state === 'transferring') {
            await this.sessions.transitionSession({
              workspaceId: latest.workspaceId,
              ownerId: latest.ownerId,
              leaseId: latest.leaseId!,
              fencingToken: latest.fencingToken!,
              expectedState: latest.state,
              nextState: 'unknown',
            })
          } else if (latest.state !== 'unknown' && latest.state !== 'closing' && latest.state !== 'closed') {
            throw new Error('workspace state cannot be quarantined from ' + latest.state)
          }
        } catch (error) {
          quarantineFailure = error
        }
        const operationDetail = operationFailure ? '; checkpoint collection also failed: ' + detail(operationFailure) : ''
        const quarantineDetail = quarantineFailure ? '; workspace quarantine failed: ' + detail(quarantineFailure) : ''
        throw new Error('vercel-workspace: checkpoint reader cleanup was not confirmed: ' +
          detail(cleanupError) + operationDetail + quarantineDetail)
      }
    }
  }

  async execute(workspaceId: string, capability: WorkspaceCapability, command: WorkspaceCommand): Promise<WorkspaceCommandResult> {
    if (!this.snapshots || !this.checkpoints) throw new Error('vercel-workspace: snapshot and checkpoint stores are required for command execution')
    const session = await this.assertSession(workspaceId, ['running'])
    if (!capability || capability.workspaceId !== workspaceId || capability.projectId !== session.projectId ||
        capability.taskId !== session.taskId || capability.sessionId !== session.sessionId ||
        capability.fencingToken !== session.fencingToken || !capability.operations.includes('execute') ||
        !capability.operations.includes('list') || !capability.operations.includes('collect') ||
        !Number.isFinite(Date.parse(capability.expiresAt)) || Date.parse(capability.expiresAt) <= this.now() ||
        !canonicalWorkspacePath(command.cwd)) {
      throw new Error('vercel-workspace: command capability or working directory is invalid')
    }
    const allowed = await this.sessions.authorizeCapability({
      token: capability.token,
      projectId: session.projectId,
      taskId: session.taskId,
      sessionId: session.sessionId,
      workspaceId,
      operation: 'execute',
      path: command.cwd === '.' ? '' : command.cwd,
      now: this.now(),
    })
    if (!allowed) throw new Error('vercel-workspace: command capability denied')
    for (const operation of ['list', 'collect'] as const) {
      const scoped = await this.sessions.authorizeCapability({
        token: capability.token,
        projectId: session.projectId,
        taskId: session.taskId,
        sessionId: session.sessionId,
        workspaceId,
        operation,
        path: '',
        now: this.now(),
      })
      if (!scoped) throw new Error('vercel-workspace: command checkpoint ' + operation + ' capability denied')
    }
    if (!Number.isSafeInteger(command.timeoutMs) || command.timeoutMs < 1 || command.timeoutMs > MAX_SESSION_COMMAND_TIMEOUT_MS ||
        !Number.isSafeInteger(command.maxOutputBytes) || command.maxOutputBytes < 1 || command.maxOutputBytes > MAX_COMMAND_OUTPUT_BYTES ||
        typeof command.command !== 'string' || !command.command.trim() || command.command.includes('\0') ||
        !Array.isArray(command.args) || command.args.length > 256 ||
        command.args.some((arg) => typeof arg !== 'string' || arg.includes('\0') || arg.length > 8_192)) {
      throw new TypeError('vercel-workspace: invalid command request')
    }
    const sandbox = await this.restoreCheckpointSandbox(session, command.signal)
    let result: WorkspaceCommandResult | undefined
    let snapshotId: string | undefined
    try {
      const user = assertWorkspaceUserHome(sandbox.asUser(WORKSPACE_USER))
      const root = posix.join(user.homeDir, 'workspace')
      const cwd = posix.resolve(root, command.cwd)
      const relative = posix.relative(root, cwd)
      if (relative === '..' || relative.startsWith('../') || posix.isAbsolute(relative)) {
        throw new Error('vercel-workspace: command working directory escapes the workspace')
      }
      const realCwd = await sandbox.fs.realpath(cwd, { signal: command.signal })
      const realRelative = posix.relative(root, realCwd)
      if (realRelative === '..' || realRelative.startsWith('../') || posix.isAbsolute(realRelative)) {
        throw new Error('vercel-workspace: command working directory resolves outside the workspace')
      }

      const capture = new CombinedTextCapture(command.maxOutputBytes)
      let remoteCommand: VercelWorkspaceCommand | undefined
      let timedOut = false
      let killRequested = false
      let terminationFailure: unknown
      const remainingSessionMs = Date.parse(session.expiresAt) - this.now()
      if (!Number.isFinite(remainingSessionMs) || command.timeoutMs > remainingSessionMs) {
        throw new RangeError('vercel-workspace: command timeout exceeds remaining workspace session lifetime')
      }
      await this.assertEgress(session.projectId)
      await sandbox.update({
        networkPolicy: 'deny-all',
        timeout: Math.min(Math.max(this.sandboxTimeoutMs, command.timeoutMs), MAX_SANDBOX_TIMEOUT_MS, remainingSessionMs),
      })
      const timeoutController = new AbortController()
      const executionSignal = command.signal ? AbortSignal.any([command.signal, timeoutController.signal]) : timeoutController.signal
      const deadline = setTimeout(() => {
        timedOut = true
        timeoutController.abort(new Error('workspace command timed out'))
        if (remoteCommand && !killRequested) {
          killRequested = true
          void remoteCommand.kill('SIGTERM').catch((error) => { terminationFailure = error })
        }
      }, command.timeoutMs)
      try {
        remoteCommand = await user.runCommand({
          cmd: command.command,
          args: [...command.args],
          cwd,
          timeoutMs: command.timeoutMs,
          signal: executionSignal,
          detached: true,
        })
        if (timedOut && !killRequested) {
          killRequested = true
          try { await remoteCommand.kill('SIGTERM') }
          catch (error) { terminationFailure = error }
        }
        let waitSettled = false
        const wait = raceAbort(remoteCommand.wait({ signal: executionSignal }), executionSignal)
          .finally(() => { waitSettled = true })
        const consume = async () => {
          for await (const log of remoteCommand!.logs({ signal: executionSignal })) {
            executionSignal.throwIfAborted()
            capture.write(log.stream, log.data)
            if (capture.truncated && !killRequested && !waitSettled) {
              killRequested = true
              try { await remoteCommand!.kill('SIGTERM') }
              catch (error) {
                terminationFailure = error
                if (!waitSettled) throw error
              }
            }
          }
        }
        const [commandResult] = await Promise.all([wait, consume()])
        if (terminationFailure) throw new Error(`vercel-workspace: timed-out command termination was not confirmed (${detail(terminationFailure)})`)
        const captured = finalizeCapture(capture.result(), (value) => this.egress.redact(value), command.maxOutputBytes)
        result = {
          exitCode: timedOut ? null : commandResult.exitCode,
          ...captured,
          timedOut,
          aborted: false,
        }
      } catch (error) {
        if (remoteCommand && !killRequested) {
          try { await remoteCommand.kill('SIGTERM') }
          catch (killError) {
            throw new Error(`vercel-workspace: command failed (${detail(error)}); remote termination was not confirmed (${detail(killError)})`)
          }
        }
        if (terminationFailure) throw new Error(`vercel-workspace: remote command termination was not confirmed (${detail(terminationFailure)})`)
        if (command.signal?.aborted) {
          if (!remoteCommand) throw new Error(`vercel-workspace: abort occurred before a remote command handle was returned; termination cannot be confirmed (${detail(error)})`)
          const captured = finalizeCapture(capture.result(), (value) => this.egress.redact(value), command.maxOutputBytes)
          result = { exitCode: null, ...captured, timedOut: false, aborted: true }
        } else if (timedOut || executionSignal.aborted || /timeout|timed out|deadline/i.test(detail(error))) {
          if (!remoteCommand) throw new Error(`vercel-workspace: timeout occurred before a remote command handle was returned; termination cannot be confirmed (${detail(error)})`)
          const captured = finalizeCapture(capture.result(), (value) => this.egress.redact(value), command.maxOutputBytes)
          result = { exitCode: null, ...captured, timedOut: true, aborted: false }
        } else {
          throw error
        }
      } finally {
        clearTimeout(deadline)
      }
      } finally {
      let snapshotFailure: unknown
      try { snapshotId = await this.stopSandbox(sandbox, session.projectId) }
      catch (error) { snapshotFailure = error }
      try {
        await sandbox.delete({ deleteOrphanSnapshots: false })
      } catch (cleanupError) {
        throw new WorkspaceTransferUnsafeError('vercel-workspace: operation sandbox cleanup was not confirmed (' +
          detail(cleanupError) + (snapshotFailure ? '; snapshot also failed: ' + detail(snapshotFailure) : '') + ')')
      }
      if (snapshotFailure) {
        throw new WorkspaceTransferUnsafeError('vercel-workspace: operation snapshot was not confirmed (' + detail(snapshotFailure) + ')')
      }
    }
    if (!result || !snapshotId) throw new Error('vercel-workspace: command completed without a result or confirmed snapshot')
    await this.commitCheckpointFromSnapshot(session, capability, snapshotId, command.signal)
    return result
  }

  async revoke(capabilityId: string, reason: string): Promise<void> {
    if (!capabilityId || typeof reason !== 'string' || !reason.trim() || reason.length > 512) {
      throw new TypeError('vercel-workspace: invalid capability revocation')
    }
    // SQLite is the provider-side authorization authority; no bearer token is
    // retained in the Vercel sandbox or in this process.
    await this.sessions.revokeCapability(capabilityId, reason)
  }

  async close(input: {
    readonly workspaceId: string
    readonly reason: string
    readonly ownerId: string
    readonly leaseId: string
    readonly fencingToken: number
  }): Promise<{ readonly confirmed: boolean; readonly detail?: string }> {
    if (typeof input.reason !== 'string' || !input.reason.trim() || input.reason.length > 512) throw new TypeError('vercel-workspace: invalid close reason')
    const session = await this.assertSession(input.workspaceId, ['creating', 'closing', 'failed', 'unknown'])
    if (input.ownerId !== this.ownerId || session.leaseId !== input.leaseId ||
        session.fencingToken !== input.fencingToken) {
      return { confirmed: false, detail: 'workspace owner or fencing token does not match' }
    }
    const matches: VercelWorkspaceSandbox[] = []
    let scanned = 0
    try {
      await this.assertEgress(session.projectId)
      const resources = await (await this.getClient()).list({
        tags: { harness_provider: PROVIDER_TAG },
      })
      for await (const sandbox of resources) {
        if (++scanned > MAX_PROVIDER_SANDBOX_SCAN) {
          return { confirmed: false, detail: 'provider sandbox scan exceeded its safety limit' }
        }
        const tags = sandbox.tags
        if (tags?.['harness_provider'] !== PROVIDER_TAG) continue
        const stableDigest = scopeDigest(session)
        const readerName = /^harness-(?:snapshot|checkpoint|recovery)-reader-[0-9a-f-]{36}$/.test(sandbox.name)
        const scopeTag = tags['harness_scope']
        const legacyCompositeReaderScope = readerName && typeof scopeTag === 'string' &&
          scopeTag.startsWith(stableDigest + ':') &&
          /^[a-f0-9]{64}$/.test(scopeTag.slice(stableDigest.length + 1))
        const readerScope = readerName && tags['harness_workspace_scope'] === stableDigest &&
          typeof scopeTag === 'string' && /^[a-f0-9]{64}$/.test(scopeTag)
        const stableScope = (tags['harness_workspace_scope'] === stableDigest &&
          (scopeTag === stableDigest || readerScope)) || scopeTag === stableDigest ||
          legacyCompositeReaderScope
        const legacyScope = sandbox.name === session.workspaceId &&
          tags['harness_scope'] === legacyScopeDigest(session)
        if (!stableScope && !legacyScope) continue
        const currentOwnerLease = tags['harness_owner_lease'] === ownerLeaseDigest(session) ||
          (tags['harness_owner'] === session.ownerId && tags['harness_lease'] === session.leaseId)
        const currentFence = stableScope && currentOwnerLease &&
          tags['harness_fence'] === String(session.fencingToken)
        const legacyFence = legacyScope && tags['harness_owner_lease'] === undefined && tags['harness_owner'] === undefined &&
          tags['harness_lease'] === undefined && tags['harness_fence'] === undefined
        const knownName = sandbox.name === session.workspaceId ||
          /^harness-workspace-operation-[0-9a-f-]{36}$/.test(sandbox.name) ||
          /^hwsr-[a-f0-9]{24}$/.test(sandbox.name) ||
          /^harness-(?:snapshot|checkpoint|recovery)-reader-[0-9a-f-]{36}$/.test(sandbox.name)
        if (!knownName || (!currentFence && !legacyFence)) {
          return { confirmed: false, detail: 'matching workspace resource has an unknown name or conflicting ownership tags' }
        }
        matches.push(sandbox)
      }
    } catch (error) {
      return { confirmed: false, detail: `could not completely discover remote workspace resources: ${detail(error)}` }
    }
    for (const sandbox of matches) {
      try {
        await this.assertEgress(session.projectId)
        // Keep checkpoint-referenced snapshots. Closing a workspace deletes only its VM resources.
        await sandbox.delete({ deleteOrphanSnapshots: false })
      } catch (error) {
        return { confirmed: false, detail: `sandbox ${sandbox.name} deletion was not confirmed: ${detail(error)}` }
      }
    }
    return { confirmed: true, detail: matches.length
      ? `deleted ${matches.length} verified workspace sandbox resource(s)`
      : 'no matching remote workspace resources remain' }
  }
}
