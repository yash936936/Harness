/** Bounded remote workspace byte readers, decoders, and staging writers. */
import { createHash } from 'node:crypto'
import type { WorkspaceTransferFile, WorkspaceTransferLimits, WorkspaceTransferChunk } from '../../architecture/contracts.js'
import { WORKSPACE_CLEANUP_STAGING_SCRIPT, WORKSPACE_HASH_SCRIPT, WORKSPACE_READ_SCRIPT, WORKSPACE_WRITE_SCRIPT } from './guest-transfer.js'
import { canonicalWorkspacePath, isWorkspaceTransferPathAllowed, validateWorkspaceTransferLimits } from '../app-core/workspace-transfer.js'

export interface WorkspaceRemoteEntry {
  readonly path: string
  readonly kind: 'file' | 'directory'
  readonly sizeBytes: number
  readonly mode: number
}

/**
 * Incrementally parses find -printf '%y\\0%s\\0%m\\0%n\\0%P\\0' output.
 * Fields are NUL-delimited so filenames containing spaces, tabs, or newlines
 * cannot corrupt record boundaries. Entries are emitted in provider order;
 * callers sort them before constructing a canonical manifest.
 */
export class WorkspaceFindRecordParser {
  private field = ''
  private fields: string[] = []
  private readonly seenPaths = new Map<string, 'file' | 'directory'>()
  private readonly pathSpellings = new Map<string, string>()
  private readonly pathsWithChildren = new Set<string>()

  constructor(private readonly maxEntries: number) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 100_000) {
      throw new RangeError('workspace transfer: maxEntries must be a positive safe integer')
    }
  }

  push(chunk: string, emit: (entry: WorkspaceRemoteEntry) => void): void {
    if (typeof chunk !== 'string') throw new TypeError('workspace transfer: find output chunk must be text')
    for (let index = 0; index < chunk.length; index += 1) {
      const char = chunk[index]!
      if (char === '\0') {
        this.fields.push(this.field)
        this.field = ''
        if (this.fields.length === 5) {
          const [kind, sizeText, modeText, linkCountText, path] = this.fields
          this.fields = []
          if (kind !== 'f' && kind !== 'd') {
            throw new TypeError('workspace transfer: symlinks and special files are not transferable')
          }
          if (!/^(0|[1-9][0-9]*)$/.test(sizeText!) || !Number.isSafeInteger(Number(sizeText))) {
            throw new TypeError('workspace transfer: invalid remote file size')
          }
          if (!/^[0-7]{1,4}$/.test(modeText!) || Number.parseInt(modeText!, 8) > 0o777) {
            throw new TypeError('workspace transfer: invalid or privileged remote file mode')
          }
          if (!/^[1-9][0-9]*$/.test(linkCountText!) || !Number.isSafeInteger(Number(linkCountText))) {
            throw new TypeError('workspace transfer: invalid remote link count')
          }
          if (kind === 'f' && Number(linkCountText) !== 1) {
            throw new TypeError('workspace transfer: hard-linked files are not transferable')
          }
          if (!path || path.length > 1_024 || path.includes('\uFFFD') || canonicalWorkspacePath(path) !== path ||
              !isWorkspaceTransferPathAllowed(path)) {
            throw new TypeError('workspace transfer: remote path is not allowed')
          }
          const segments = path.split('/')
          let foldedPrefix = ''
          let originalPrefix = ''
          for (let index = 0; index < segments.length; index += 1) {
            foldedPrefix = foldedPrefix ? `${foldedPrefix}/${segments[index]!.toLocaleLowerCase('en-US')}` : segments[index]!.toLocaleLowerCase('en-US')
            originalPrefix = originalPrefix ? `${originalPrefix}/${segments[index]}` : segments[index]!
            const previousSpelling = this.pathSpellings.get(foldedPrefix)
            if (previousSpelling !== undefined && previousSpelling !== originalPrefix) {
              throw new TypeError('workspace transfer: remote paths contain a case-insensitive collision')
            }
            this.pathSpellings.set(foldedPrefix, originalPrefix)
            if (index < segments.length - 1) this.pathsWithChildren.add(foldedPrefix)
            if (index < segments.length - 1 && this.seenPaths.get(foldedPrefix) === 'file') {
              throw new TypeError('workspace transfer: a remote file path is also used as a directory')
            }
          }
          const folded = path.toLocaleLowerCase('en-US')
          if (kind === 'f' && this.pathsWithChildren.has(folded)) {
            throw new TypeError('workspace transfer: a remote file path is also used as a directory')
          }
          if (this.seenPaths.has(folded)) {
            throw new TypeError('workspace transfer: remote paths contain a case-insensitive collision')
          }
          this.seenPaths.set(folded, kind === 'f' ? 'file' : 'directory')
          this.entryCount += 1
          if (this.entryCount > this.maxEntries) {
            throw new RangeError('workspace transfer: remote entry count exceeds its limit')
          }
          const entry: WorkspaceRemoteEntry = {
            path,
            kind: kind === 'f' ? 'file' : 'directory',
            sizeBytes: kind === 'd' ? 0 : Number(sizeText),
            mode: Number.parseInt(modeText!, 8),
          }
          emit(entry)
        }
      } else {
        this.field += char
        const fieldLimit = this.fields.length === 0 ? 1 : this.fields.length === 1 ? 20 : this.fields.length === 2 ? 4 : this.fields.length === 3 ? 10 : 1_024
        if (this.field.length > fieldLimit) throw new RangeError('workspace transfer: remote metadata field exceeds its limit')
      }
    }
  }

  private entryCount = 0

  finish(): void {
    if (this.field.length !== 0 || this.fields.length !== 0) {
      throw new TypeError('workspace transfer: remote enumeration ended with a truncated record')
    }
  }
}

/**
 * Decodes base64 log output into bounded byte chunks without retaining the
 * complete encoded file or complete decoded file in memory.
 */
export class BoundedBase64Decoder {
  private pending = ''
  private totalBytes = 0

  constructor(
    private readonly chunkBytes: number,
    private readonly maxBytes: number,
  ) {
    if (!Number.isSafeInteger(chunkBytes) || chunkBytes < 3 || chunkBytes > 1_048_576 ||
        !Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > 536_870_912) {
      throw new RangeError('workspace transfer: invalid base64 decoder limits')
    }
  }

  push(encoded: string, emit: (bytes: Uint8Array) => void): void {
    if (typeof encoded !== 'string' || !/^[A-Za-z0-9+/=]*$/.test(encoded)) {
      throw new TypeError('workspace transfer: remote base64 output contains invalid characters')
    }
    let offset = 0
    const maxEncoded = Math.floor(this.chunkBytes / 3) * 4
    while (offset < encoded.length) {
      const take = Math.min(maxEncoded, encoded.length - offset)
      this.pending += encoded.slice(offset, offset + take)
      offset += take
      this.flushCompleteGroups(emit, false)
    }
  }

  finish(emit: (bytes: Uint8Array) => void): void {
    this.flushCompleteGroups(emit, true)
    if (this.pending.length !== 0) throw new TypeError('workspace transfer: remote base64 output is truncated')
  }

  private flushCompleteGroups(emit: (bytes: Uint8Array) => void, final: boolean): void {
    while (this.pending.length >= 4) {
      const maxEncoded = Math.floor(this.chunkBytes / 3) * 4
      const available = Math.max(0, this.pending.length - 4)
      const take = Math.min(available - (available % 4), maxEncoded)
      if (take <= 0) break
      const value = this.pending.slice(0, take)
      this.pending = this.pending.slice(take)
      if (value.includes('=')) throw new TypeError('workspace transfer: base64 padding appeared before end of stream')
      this.emitDecoded(value, emit)
    }
    if (final && this.pending.length > 0) {
      if (this.pending.length % 4 !== 0 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(this.pending)) {
        throw new TypeError(this.pending.length % 4 !== 0
          ? 'workspace transfer: remote base64 output is truncated'
          : 'workspace transfer: remote base64 output has invalid final padding')
      }
      const value = this.pending
      this.pending = ''
      this.emitDecoded(value, emit)
    }
  }

  private emitDecoded(encoded: string, emit: (bytes: Uint8Array) => void): void {
    const bytes = Buffer.from(encoded, 'base64')
    // Buffer's decoder is intentionally permissive. Require canonical base64 so
    // non-zero pad bits and alternate malformed encodings cannot pass silently.
    if (bytes.toString('base64') !== encoded) {
      throw new TypeError('workspace transfer: remote base64 output is not canonical')
    }
    if (bytes.byteLength > this.chunkBytes || this.totalBytes + bytes.byteLength > this.maxBytes) {
      throw new RangeError('workspace transfer: decoded bytes exceed the configured limit')
    }
    this.totalBytes += bytes.byteLength
    if (bytes.byteLength) emit(new Uint8Array(bytes))
  }

  get bytesDecoded(): number {
    return this.totalBytes
  }
}


/** Minimal Vercel command surface needed for bounded stdin uploads. */
export interface WorkspaceStdinCommand {
  writeStdin(data: Uint8Array): Promise<void>
  closeStdin(): Promise<void>
  wait(options?: { signal?: AbortSignal }): Promise<{ readonly exitCode: number | null }>
  kill(signal?: 'SIGHUP' | 'SIGINT' | 'SIGQUIT' | 'SIGKILL' | 'SIGTERM' | 'SIGCONT' | 'SIGSTOP' | number): Promise<void>
}


/** Minimal streaming command surface needed for remote reads. */
export interface WorkspaceReadCommand {
  logs(options?: { signal?: AbortSignal }): AsyncIterable<{ readonly stream: 'stdout' | 'stderr'; readonly data: string }>
  wait(options?: { signal?: AbortSignal }): Promise<{ readonly exitCode: number | null }>
  kill(signal?: 'SIGHUP' | 'SIGINT' | 'SIGQUIT' | 'SIGKILL' | 'SIGTERM' | 'SIGCONT' | 'SIGSTOP' | number): Promise<void>
}

export interface WorkspaceTransferRemoteUser {
  readonly homeDir: string
  runCommand(options: {
    cmd: string
    args: string[]
    cwd?: string
    timeoutMs?: number
    signal?: AbortSignal
    stdin?: true
    detached: true
  }): Promise<WorkspaceReadCommand & Partial<WorkspaceStdinCommand>>
}

const MAX_TRANSFER_COMMAND_TIMEOUT_MS = 45 * 60 * 1_000
const DEFAULT_TRANSFER_COMMAND_TIMEOUT_MS = 15 * 60 * 1_000
const MAX_TRANSFER_STDERR_BYTES = 64 * 1024

function validateTransferCommandTimeout(timeoutMs: number): void {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > MAX_TRANSFER_COMMAND_TIMEOUT_MS) {
    throw new RangeError('workspace transfer: command timeout is outside its allowed range')
  }
}

/** Remove the private staging directory before a new immutable snapshot is published. */
export async function cleanupWorkspaceTransferStaging(
  user: WorkspaceTransferRemoteUser,
  signal?: AbortSignal,
): Promise<void> {
  const command = await user.runCommand({
    cmd: 'node',
    args: ['-e', WORKSPACE_CLEANUP_STAGING_SCRIPT, user.homeDir],
    cwd: user.homeDir,
    timeoutMs: DEFAULT_TRANSFER_COMMAND_TIMEOUT_MS,
    signal,
    detached: true,
  })
  let stderrBytes = 0
  try {
    for await (const log of command.logs({ signal })) {
      if (log.stream === 'stderr') {
        stderrBytes += Buffer.byteLength(log.data, 'utf8')
        if (stderrBytes > MAX_TRANSFER_STDERR_BYTES) {
          throw new RangeError('workspace transfer: staging cleanup stderr exceeds its limit')
        }
      }
    }
    const result = await command.wait({ signal })
    if (result.exitCode !== 0) throw new Error('workspace transfer: staging cleanup command failed')
  } catch (error) {
    try { await command.kill('SIGTERM') } catch { /* command may have exited */ }
    try { await command.wait({ signal }) } catch { /* preserve cleanup failure */ }
    throw error
  }
}

/** Start a no-follow remote reader rooted at the dedicated user's workspace. */
export async function startWorkspaceTransferReadCommand(
  user: WorkspaceTransferRemoteUser,
  file: Pick<WorkspaceTransferFile, 'path' | 'sizeBytes' | 'sha256'> & { readonly mode?: number },
  limits: WorkspaceTransferLimits,
  options: { readonly signal?: AbortSignal; readonly timeoutMs?: number } = {},
): Promise<WorkspaceReadCommand> {
  validateWorkspaceTransferLimits(limits)
  if (limits.chunkBytes < 3) throw new RangeError('workspace transfer: remote Base64 reads require chunkBytes of at least 3')
  if (!file || canonicalWorkspacePath(file.path) !== file.path || !isWorkspaceTransferPathAllowed(file.path)) {
    throw new TypeError('workspace transfer: read path is not allowed')
  }
  if (!Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 0 || file.sizeBytes > limits.maxFileBytes) {
    throw new RangeError('workspace transfer: read size exceeds its limit')
  }
  if (typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256)) {
    throw new TypeError('workspace transfer: read SHA-256 is invalid')
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TRANSFER_COMMAND_TIMEOUT_MS
  validateTransferCommandTimeout(timeoutMs)
  return user.runCommand({
    cmd: 'node',
    args: [
      '-e',
      WORKSPACE_READ_SCRIPT,
      'workspace',
      file.path,
      String(file.sizeBytes),
      file.sha256,
      String(limits.maxFileBytes),
      String(limits.chunkBytes),
      file.mode === undefined ? '-' : String(file.mode),
    ],
    cwd: user.homeDir,
    timeoutMs,
    signal: options.signal,
    detached: true,
  })
}

/** Start a no-follow guest-side hasher without returning file contents. */
export async function startWorkspaceTransferHashCommand(
  user: WorkspaceTransferRemoteUser,
  file: Pick<WorkspaceTransferFile, 'path' | 'sizeBytes'> & { readonly mode: number },
  limits: WorkspaceTransferLimits,
  options: { readonly signal?: AbortSignal; readonly timeoutMs?: number } = {},
): Promise<WorkspaceReadCommand> {
  validateWorkspaceTransferLimits(limits)
  if (!file || canonicalWorkspacePath(file.path) !== file.path || !isWorkspaceTransferPathAllowed(file.path)) {
    throw new TypeError('workspace transfer: hash path is not allowed')
  }
  if (!Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 0 || file.sizeBytes > limits.maxFileBytes) {
    throw new RangeError('workspace transfer: hash size exceeds its limit')
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TRANSFER_COMMAND_TIMEOUT_MS
  validateTransferCommandTimeout(timeoutMs)
  return user.runCommand({
    cmd: 'node',
    args: [
      '-e',
      WORKSPACE_HASH_SCRIPT,
      'workspace',
      file.path,
      String(file.sizeBytes),
      '-',
      String(limits.maxFileBytes),
      String(limits.chunkBytes),
      String(file.mode),
    ],
    cwd: user.homeDir,
    timeoutMs,
    signal: options.signal,
    detached: true,
  })
}

/** Hash a file remotely using a fixed-size guest buffer; stdout is digest-only. */
export async function hashWorkspaceTransferFile(
  user: WorkspaceTransferRemoteUser,
  file: Pick<WorkspaceTransferFile, 'path' | 'sizeBytes'>,
  limits: WorkspaceTransferLimits,
  options: { readonly signal?: AbortSignal; readonly timeoutMs?: number } = {},
): Promise<string> {
  const command = await startWorkspaceTransferHashCommand(user, file, limits, options)
  let stdout = ''
  let stdoutBytes = 0
  let stderrBytes = 0
  let settled = false
  try {
    for await (const log of command.logs({ signal: options.signal })) {
      options.signal?.throwIfAborted()
      if (log.stream === 'stdout') {
        stdoutBytes += Buffer.byteLength(log.data, 'utf8')
        if (stdoutBytes > 128) throw new RangeError('workspace transfer: remote hash output exceeds its limit')
        stdout += log.data
      } else if (log.stream === 'stderr') {
        stderrBytes += Buffer.byteLength(log.data, 'utf8')
        if (stderrBytes > MAX_TRANSFER_STDERR_BYTES) {
          throw new RangeError('workspace transfer: remote hash stderr exceeds its limit')
        }
      } else {
        throw new TypeError('workspace transfer: remote hash returned an unknown stream')
      }
    }
    const result = await command.wait({ signal: options.signal })
    settled = true
    if (result.exitCode !== 0) {
      throw new Error('workspace transfer: remote hasher exited with code ' + String(result.exitCode))
    }
    if (!/^[a-f0-9]{64}\n$/.test(stdout)) {
      throw new TypeError('workspace transfer: remote hasher returned an invalid digest')
    }
    return stdout.slice(0, 64)
  } catch (error) {
    if (!settled) {
      try { await command.kill('SIGTERM') } catch { /* best-effort termination before caller cleanup */ }
      try { await command.wait() } catch { /* preserve the original hash failure */ }
      settled = true
    }
    throw error
  } finally {
    if (!settled) {
      try { await command.kill('SIGTERM') } catch { /* consumer may have stopped early */ }
      try { await command.wait() } catch { /* preserve cancellation */ }
    }
  }
}

/**
 * Return a lazy WorkspaceTransferFile backed by a bounded base64 log stream.
 * The command starts only when the consumer iterates chunks. Early iterator
 * closure kills the remote reader; successful completion verifies byte count,
 * SHA-256, and the remote exit code.
 */
export function createWorkspaceTransferFileFromLogs(
  input: {
    readonly path: string
    readonly sizeBytes: number
    readonly sha256: string
    readonly limits: WorkspaceTransferLimits
    readonly startCommand: () => Promise<WorkspaceReadCommand>
    readonly signal?: AbortSignal
  },
): WorkspaceTransferFile {
  const { path, sizeBytes, sha256, limits, startCommand, signal } = input
  validateWorkspaceTransferLimits(limits)
  if (canonicalWorkspacePath(path) !== path || !isWorkspaceTransferPathAllowed(path)) {
    throw new TypeError('workspace transfer: read path is not allowed')
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0 || sizeBytes > limits.maxFileBytes) {
    throw new RangeError('workspace transfer: read size exceeds its limit')
  }
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new TypeError('workspace transfer: read SHA-256 is invalid')

  async function* readChunks(): AsyncGenerator<WorkspaceTransferChunk> {
    signal?.throwIfAborted()
    const command = await startCommand()
    let settled = false
    const wait = Promise.resolve().then(() => command.wait()).then(
      (result) => ({ ok: true as const, result }),
      (error: unknown) => ({ ok: false as const, error }),
    )
    const decoder = new BoundedBase64Decoder(Math.max(3, limits.chunkBytes), sizeBytes)
    const digest = createHash('sha256')
    const maxEncodedSlice = Math.max(4, Math.floor(Math.max(3, limits.chunkBytes) / 3) * 4)
    const expectedEncodedBytes = Math.ceil(sizeBytes / 3) * 4
    let encodedBytes = 0
    let stderrBytes = 0
    let offset = 0
    try {
      for await (const log of command.logs({ signal })) {
        signal?.throwIfAborted()
        if (log.stream === 'stderr') {
          stderrBytes += Buffer.byteLength(log.data, 'utf8')
          if (stderrBytes > MAX_TRANSFER_STDERR_BYTES) {
            throw new RangeError('workspace transfer: remote read stderr exceeds its limit')
          }
          continue
        }
        if (log.stream !== 'stdout') throw new TypeError('workspace transfer: remote read returned an unknown stream')
        encodedBytes += Buffer.byteLength(log.data, 'utf8')
        if (encodedBytes > expectedEncodedBytes) {
          throw new RangeError('workspace transfer: remote read output exceeds its declared size')
        }
        for (let cursor = 0; cursor < log.data.length; cursor += maxEncodedSlice) {
          const encoded = log.data.slice(cursor, cursor + maxEncodedSlice)
          const decoded: Uint8Array[] = []
          decoder.push(encoded, (bytes) => decoded.push(bytes))
          for (const bytes of decoded) {
            for (let start = 0; start < bytes.byteLength; start += limits.chunkBytes) {
              const part = bytes.subarray(start, Math.min(bytes.byteLength, start + limits.chunkBytes))
              digest.update(part)
              const chunk: WorkspaceTransferChunk = { offset, bytes: part }
              offset += part.byteLength
              yield chunk
            }
          }
        }
      }
      const finalChunks: Uint8Array[] = []
      decoder.finish((bytes) => finalChunks.push(bytes))
      for (const bytes of finalChunks) {
        for (let start = 0; start < bytes.byteLength; start += limits.chunkBytes) {
          const part = bytes.subarray(start, Math.min(bytes.byteLength, start + limits.chunkBytes))
          digest.update(part)
          const chunk: WorkspaceTransferChunk = { offset, bytes: part }
          offset += part.byteLength
          yield chunk
        }
      }
      const waited = await wait
      settled = true
      if (!waited.ok) throw waited.error
      const result = waited.result
      if (result.exitCode !== 0) {
        throw new Error('workspace transfer: remote reader exited with code ' + String(result.exitCode))
      }
      if (encodedBytes !== expectedEncodedBytes || offset !== sizeBytes) {
        throw new TypeError('workspace transfer: remote read byte count does not match its declaration')
      }
      if (digest.digest('hex') !== sha256) {
        throw new TypeError('workspace transfer: remote read SHA-256 mismatch')
      }
    } catch (error) {
      if (!settled) {
        try { await command.kill('SIGTERM') } catch { /* best-effort termination before caller cleanup */ }
        try { await wait } catch { /* preserve the original read failure */ }
        settled = true
      }
      throw error
    } finally {
      if (!settled) {
        try { await command.kill('SIGTERM') } catch { /* consumer may have stopped early */ }
        try { await wait } catch { /* preserve iterator cancellation */ }
      }
    }
  }

  const chunks: AsyncIterable<WorkspaceTransferChunk> = {
    [Symbol.asyncIterator]: () => readChunks(),
  }
  return { path, sizeBytes, sha256, chunks }
}

/** Start a private, no-follow staging writer below the dedicated user's home. */
export async function startWorkspaceTransferStagingWriter(
  user: WorkspaceTransferRemoteUser,
  input: { readonly stagingPath: string; readonly sizeBytes: number; readonly sha256: string },
  limits: WorkspaceTransferLimits,
  options: { readonly signal?: AbortSignal; readonly timeoutMs?: number } = {},
): Promise<WorkspaceStdinCommand> {
  validateWorkspaceTransferLimits(limits)
  if (user.homeDir !== '/home/harness' || !input.stagingPath || input.stagingPath.length > 512 ||
      input.stagingPath.startsWith('/') || input.stagingPath.split('/').some((part) => !/^[A-Za-z0-9_-]{1,128}$/.test(part))) {
    throw new TypeError('workspace transfer: staging path is not allowed')
  }
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 0 || input.sizeBytes > limits.maxFileBytes) {
    throw new RangeError('workspace transfer: staging size exceeds its limit')
  }
  if (!/^[a-f0-9]{64}$/.test(input.sha256)) throw new TypeError('workspace transfer: staging SHA-256 is invalid')
  const timeoutMs = options.timeoutMs ?? DEFAULT_TRANSFER_COMMAND_TIMEOUT_MS
  validateTransferCommandTimeout(timeoutMs)
  const command = await user.runCommand({
    cmd: 'node',
    args: [
      '-e',
      WORKSPACE_WRITE_SCRIPT,
      user.homeDir,
      input.stagingPath,
      String(input.sizeBytes),
      input.sha256,
      String(limits.maxFileBytes),
      String(limits.chunkBytes),
    ],
    cwd: user.homeDir,
    timeoutMs,
    signal: options.signal,
    stdin: true,
    detached: true,
  })
  if (typeof command.writeStdin !== 'function' || typeof command.closeStdin !== 'function') {
    try { await command.kill('SIGTERM') } catch { /* no usable stdin channel */ }
    throw new TypeError('workspace transfer: remote command does not support streaming stdin')
  }
  return command as WorkspaceStdinCommand
}

/**
 * Stream one validated workspace file into a remote staging command.
 *
 * The caller must create an exclusive staging target and remove it if this
 * function rejects. The stream is hashed while it is sent, so no file-sized
 * buffer is created on the host. A failed stream always attempts to terminate
 * the remote writer before returning.
 */
export async function writeWorkspaceTransferFileToStdin(
  file: WorkspaceTransferFile,
  command: WorkspaceStdinCommand,
  limits: WorkspaceTransferLimits,
  signal?: AbortSignal,
): Promise<void> {
  const digest = createHash('sha256')
  let offset = 0
  let closed = false
  let settled = false
  try {
  validateWorkspaceTransferLimits(limits)
  if (!file || canonicalWorkspacePath(file.path) !== file.path ||
      !isWorkspaceTransferPathAllowed(file.path)) {
    throw new TypeError('workspace transfer: upload path is not allowed')
  }
  if (!Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 0 || file.sizeBytes > limits.maxFileBytes) {
    throw new RangeError('workspace transfer: upload size exceeds its limit')
  }
  if (typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256)) {
    throw new TypeError('workspace transfer: upload SHA-256 is invalid')
  }
  if (!file.chunks || typeof file.chunks[Symbol.asyncIterator] !== 'function') {
    throw new TypeError('workspace transfer: upload chunks must be an async iterable')
  }

    for await (const chunk of file.chunks) {
      signal?.throwIfAborted()
      if (!chunk || !Number.isSafeInteger(chunk.offset) || chunk.offset !== offset) {
        throw new TypeError('workspace transfer: upload chunks must have contiguous offsets')
      }
      if (!(chunk.bytes instanceof Uint8Array) || chunk.bytes.byteLength === 0 ||
          chunk.bytes.byteLength > limits.chunkBytes) {
        throw new RangeError('workspace transfer: upload chunk is empty or exceeds its limit')
      }
      offset += chunk.bytes.byteLength
      if (!Number.isSafeInteger(offset) || offset > file.sizeBytes || offset > limits.maxFileBytes) {
        throw new RangeError('workspace transfer: upload exceeds its declared size')
      }
      digest.update(chunk.bytes)
      await command.writeStdin(chunk.bytes)
    }
    if (offset !== file.sizeBytes) {
      throw new TypeError('workspace transfer: uploaded byte count does not match its declaration')
    }
    if (digest.digest('hex') !== file.sha256) {
      throw new TypeError('workspace transfer: uploaded file SHA-256 mismatch')
    }
    signal?.throwIfAborted()
    await command.closeStdin()
    closed = true
    const result = await command.wait({ signal })
    settled = true
    if (result.exitCode !== 0) {
      throw new Error('workspace transfer: remote staging writer exited with code ' + String(result.exitCode))
    }
  } catch (error) {
    if (!settled) {
      try { await command.kill('SIGTERM') } catch { /* best-effort termination before staging cleanup */ }
      if (!closed) {
        try { await command.closeStdin() } catch { /* command may already have exited */ }
      }
      try { await command.wait() } catch { /* preserve the original transfer failure */ }
    }
    throw error
  }
}


/** Create a lazy bounded read file backed by the no-follow guest reader. */
export function createWorkspaceTransferReadFile(
  user: WorkspaceTransferRemoteUser,
  file: Pick<WorkspaceTransferFile, 'path' | 'sizeBytes' | 'sha256'> & { readonly mode?: number },
  limits: WorkspaceTransferLimits,
  options: { readonly signal?: AbortSignal; readonly timeoutMs?: number } = {},
): WorkspaceTransferFile {
  validateWorkspaceTransferLimits(limits)
  if (limits.chunkBytes < 3) throw new RangeError('workspace transfer: remote Base64 reads require chunkBytes of at least 3')
  return createWorkspaceTransferFileFromLogs({
    ...file,
    limits,
    signal: options.signal,
    startCommand: () => startWorkspaceTransferReadCommand(user, file, limits, options),
  })
}

/** Stream a transfer file into an exclusive private staging target. */
export async function stageWorkspaceTransferFile(
  user: WorkspaceTransferRemoteUser,
  file: WorkspaceTransferFile,
  stagingPath: string,
  limits: WorkspaceTransferLimits,
  options: { readonly signal?: AbortSignal; readonly timeoutMs?: number } = {},
): Promise<void> {
  const command = await startWorkspaceTransferStagingWriter(user, {
    stagingPath,
    sizeBytes: file.sizeBytes,
    sha256: file.sha256,
  }, limits, options)
  await writeWorkspaceTransferFileToStdin(file, command, limits, options.signal)
}
