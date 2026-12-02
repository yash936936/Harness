import { posix } from 'node:path'
import type { WorkspaceSnapshotEntry, WorkspaceSnapshotManifest, WorkspaceTransferLimits } from '../../architecture/contracts.js'
import { isWorkspaceTransferPathAllowed, validateWorkspaceSnapshotManifest, validateWorkspaceTransferLimits, workspaceManifestSha256 } from '../app-core/workspace-transfer.js'
import { WorkspaceFindRecordParser } from './transfer-streams.js'

export interface VercelWorkspaceFileEntry {
  readonly name: string
}

export interface VercelWorkspaceFileStat {
  readonly size: number
  readonly mode: number
  /** Node Stats link count; files with multiple hard links can alias secret files outside the workspace. */
  readonly nlink: number
  isFile(): boolean
  isDirectory(): boolean
  isSymbolicLink(): boolean
}

export interface VercelWorkspaceFileSystem {
  readdir(path: string, options: { withFileTypes: true; signal?: AbortSignal }): Promise<readonly VercelWorkspaceFileEntry[]>
  lstat(path: string, options?: { signal?: AbortSignal }): Promise<VercelWorkspaceFileStat>
  realpath(path: string, options?: { signal?: AbortSignal }): Promise<string>
}

export type WorkspaceTreeEntry =
  | { readonly path: string; readonly kind: 'directory'; readonly sizeBytes: 0; readonly mode: number }
  | { readonly path: string; readonly kind: 'file'; readonly sizeBytes: number; readonly mode: number }

export interface WorkspaceTreeEnumeration {
  readonly entries: readonly WorkspaceTreeEntry[]
  readonly fileCount: number
  readonly totalBytes: number
}

/**
 * Build a deterministic manifest from bounded metadata and one-file-at-a-time
 * remote hash callbacks. File bytes never cross this boundary or accumulate in
 * host memory.
 */
export async function createWorkspaceSnapshotManifestFromTree(input: {
  readonly snapshotId: string
  readonly projectId: string
  readonly taskId: string
  readonly createdAt: string
  readonly tree: WorkspaceTreeEnumeration
  readonly limits: WorkspaceTransferLimits
  readonly hashFile: (entry: Extract<WorkspaceTreeEntry, { readonly kind: 'file' }>) => Promise<string>
  readonly signal?: AbortSignal
}): Promise<WorkspaceSnapshotManifest> {
  validateWorkspaceTransferLimits(input.limits)
  const { tree, limits } = input
  if (!tree || !Array.isArray(tree.entries) || tree.entries.length > limits.maxEntries) {
    throw new RangeError('vercel-workspace: snapshot entry count exceeds its limit')
  }
  if (!Number.isSafeInteger(tree.fileCount) || tree.fileCount < 0 || tree.fileCount > limits.maxFiles ||
      !Number.isSafeInteger(tree.totalBytes) || tree.totalBytes < 0 || tree.totalBytes > limits.maxTotalBytes) {
    throw new RangeError('vercel-workspace: snapshot metadata exceeds transfer quotas')
  }
  const entries: WorkspaceSnapshotEntry[] = []
  let fileCount = 0
  let totalBytes = 0
  let previousPath: string | undefined
  for (const entry of tree.entries) {
    input.signal?.throwIfAborted()
    if (!entry || typeof entry !== 'object' || !entry.path ||
        !isWorkspaceTransferPathAllowed(entry.path) ||
        (previousPath !== undefined && previousPath >= entry.path) ||
        !Number.isSafeInteger(entry.mode) || entry.mode < 0 || entry.mode > 0o777) {
      throw new TypeError('vercel-workspace: snapshot metadata is not canonical')
    }
    previousPath = entry.path
    if (entry.kind === 'directory') {
      if (entry.sizeBytes !== 0) throw new TypeError('vercel-workspace: directory snapshot entries must have zero size')
      entries.push({ path: entry.path, kind: 'directory', sizeBytes: 0, mode: entry.mode })
      continue
    }
    if (entry.kind !== 'file' || !Number.isSafeInteger(entry.sizeBytes) ||
        entry.sizeBytes < 0 || entry.sizeBytes > limits.maxFileBytes) {
      throw new RangeError('vercel-workspace: snapshot file size exceeds its limit')
    }
    fileCount += 1
    totalBytes += entry.sizeBytes
    if (fileCount > limits.maxFiles || !Number.isSafeInteger(totalBytes) || totalBytes > limits.maxTotalBytes) {
      throw new RangeError('vercel-workspace: snapshot aggregate quota exceeded')
    }
    const sha256 = await input.hashFile(entry)
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new TypeError('vercel-workspace: guest returned an invalid file digest')
    entries.push({ path: entry.path, kind: 'file', sizeBytes: entry.sizeBytes, sha256, mode: entry.mode })
  }
  if (fileCount !== tree.fileCount || totalBytes !== tree.totalBytes) {
    throw new TypeError('vercel-workspace: snapshot metadata totals do not match its entries')
  }
  const payload = {
    formatVersion: 1 as const,
    snapshotId: input.snapshotId,
    projectId: input.projectId,
    taskId: input.taskId,
    entries,
    totalBytes,
  }
  const manifest: WorkspaceSnapshotManifest = {
    ...payload,
    manifestSha256: workspaceManifestSha256(payload),
    createdAt: input.createdAt,
  }
  validateWorkspaceSnapshotManifest(manifest, limits)
  return manifest
}


/**
 * Build a bounded metadata result from streaming find -printf output.
 * The parser validates paths, modes, links and collisions; this layer enforces
 * transfer quotas and sorts the bounded result into canonical manifest order.
 */
export async function enumerateWorkspaceTreeFromFindOutput(
  chunks: AsyncIterable<string>,
  limits: WorkspaceTransferLimits,
  signal?: AbortSignal,
): Promise<WorkspaceTreeEnumeration> {
  validateWorkspaceTransferLimits(limits)
  if (!chunks || typeof chunks[Symbol.asyncIterator] !== 'function') {
    throw new TypeError('vercel-workspace: find output must be an async iterable')
  }
  const parser = new WorkspaceFindRecordParser(limits.maxEntries)
  const entries: WorkspaceTreeEntry[] = []
  const maxOutputBytes = Math.min(128 * 1024 * 1024, limits.maxEntries * 4_200)
  let outputBytes = 0
  let fileCount = 0
  let totalBytes = 0

  for await (const chunk of chunks) {
    signal?.throwIfAborted()
    if (typeof chunk !== 'string') throw new TypeError('vercel-workspace: find output chunk must be text')
    outputBytes += Buffer.byteLength(chunk, 'utf8')
    if (outputBytes > maxOutputBytes) throw new RangeError('vercel-workspace: find metadata output exceeds its limit')
    parser.push(chunk, (entry) => {
      if (entry.kind === 'file') {
        fileCount += 1
        if (fileCount > limits.maxFiles || entry.sizeBytes > limits.maxFileBytes) {
          throw new RangeError('vercel-workspace: workspace file quota exceeded')
        }
        totalBytes += entry.sizeBytes
        if (!Number.isSafeInteger(totalBytes) || totalBytes > limits.maxTotalBytes) {
          throw new RangeError('vercel-workspace: workspace byte quota exceeded')
        }
        entries.push({ path: entry.path, kind: 'file', sizeBytes: entry.sizeBytes, mode: entry.mode })
      } else {
        entries.push({ path: entry.path, kind: 'directory', sizeBytes: 0, mode: entry.mode })
      }
    })
  }
  parser.finish()
  entries.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0)
  return { entries, fileCount, totalBytes }
}

function inside(root: string, candidate: string): boolean {
  const relative = posix.relative(root, candidate)
  return relative === '' || (relative !== '..' && !relative.startsWith('../') && !posix.isAbsolute(relative))
}

/**
 * Enumerate workspace metadata without following links or accepting special files.
 * File contents and hashes are deliberately not produced here. A separate bounded,
 * no-follow byte reader must revalidate file identity before every read.
 */
export async function enumerateWorkspaceTree(
  fs: VercelWorkspaceFileSystem,
  rootPath: string,
  limits: WorkspaceTransferLimits,
  signal?: AbortSignal,
): Promise<WorkspaceTreeEnumeration> {
  validateWorkspaceTransferLimits(limits)
  if (!fs || typeof rootPath !== 'string' || !rootPath.startsWith('/') || rootPath.includes('\0')) {
    throw new TypeError('vercel-workspace: invalid filesystem root')
  }
  const root = await fs.realpath(rootPath, { signal })
  if (!posix.isAbsolute(root) || root !== rootPath) {
    throw new Error('vercel-workspace: workspace root resolves outside its dedicated path')
  }
  const entries: WorkspaceTreeEntry[] = []
  let fileCount = 0
  let totalBytes = 0

  const walk = async (absoluteDirectory: string, relativeDirectory: string): Promise<void> => {
    signal?.throwIfAborted()
    const children = await fs.readdir(absoluteDirectory, { withFileTypes: true, signal })
    if (!Array.isArray(children)) throw new Error('vercel-workspace: provider returned invalid directory entries')
    // Refuse an oversized directory before allocating/sorting a second name array
    // or issuing per-entry metadata calls. The provider has already materialized
    // readdir's result, but no further work or duplicate allocation is needed.
    if (children.length > limits.maxEntries - entries.length) {
      throw new RangeError('vercel-workspace: workspace entry count exceeds its limit')
    }
    const names = children.map((entry) => entry.name)
    if (names.some((name) => typeof name !== 'string' || !name || name === '.' || name === '..' || name.includes('/') || name.includes('\\') || /[\u0000-\u001f\u007f]/.test(name))) {
      throw new Error('vercel-workspace: provider returned an invalid directory entry')
    }
    names.sort((a, b) => a < b ? -1 : a > b ? 1 : 0)
    const foldedNames = new Set<string>()
    for (const name of names) {
      const folded = name.toLocaleLowerCase('en-US')
      if (foldedNames.has(folded)) throw new Error('vercel-workspace: provider returned duplicate or case-colliding names')
      foldedNames.add(folded)
    }
    for (const name of names) {
      signal?.throwIfAborted()
      if (entries.length >= limits.maxEntries) {
        throw new RangeError('vercel-workspace: workspace entry count exceeds its limit')
      }
      const path = relativeDirectory ? `${relativeDirectory}/${name}` : name
      if (!isWorkspaceTransferPathAllowed(path)) {
        throw new Error('vercel-workspace: workspace contains a blocked secret-bearing path')
      }
      const absolute = posix.join(absoluteDirectory, name)
      const stat = await fs.lstat(absolute, { signal })
      if (!stat || !Number.isSafeInteger(stat.mode) || stat.mode < 0 || stat.mode > 0o177777 ||
          typeof stat.isFile !== 'function' || typeof stat.isDirectory !== 'function' || typeof stat.isSymbolicLink !== 'function') {
        throw new Error('vercel-workspace: provider returned invalid filesystem metadata')
      }
      if (stat.isSymbolicLink()) throw new Error('vercel-workspace: symbolic links are not transferable')
      if (stat.isFile() && stat.isDirectory()) throw new Error('vercel-workspace: provider returned conflicting filesystem types')
      const resolved = await fs.realpath(absolute, { signal })
      if (!inside(root, resolved)) throw new Error('vercel-workspace: filesystem entry resolves outside the workspace')
      // Reject even an in-root link if the entry was swapped after lstat().
      if (resolved !== absolute) throw new Error('vercel-workspace: symbolic links are not transferable')
      if (stat.isDirectory()) {
        entries.push({ path, kind: 'directory', sizeBytes: 0, mode: stat.mode & 0o777 })
        if (entries.length > limits.maxEntries) throw new RangeError('vercel-workspace: workspace entry count exceeds its limit')
        await walk(absolute, path)
        continue
      }
      if (!stat.isFile()) throw new Error('vercel-workspace: special filesystem entries are not transferable')
      if (!Number.isSafeInteger(stat.nlink) || stat.nlink !== 1) {
        throw new Error('vercel-workspace: hard-linked files are not transferable')
      }
      if (!Number.isSafeInteger(stat.size) || stat.size < 0 || stat.size > limits.maxFileBytes) {
        throw new RangeError('vercel-workspace: workspace file size exceeds its limit')
      }
      fileCount += 1
      totalBytes += stat.size
      if (fileCount > limits.maxFiles || !Number.isSafeInteger(totalBytes) || totalBytes > limits.maxTotalBytes) {
        throw new RangeError('vercel-workspace: workspace transfer quota exceeded')
      }
      entries.push({ path, kind: 'file', sizeBytes: stat.size, mode: stat.mode & 0o777 })
      if (entries.length > limits.maxEntries) throw new RangeError('vercel-workspace: workspace entry count exceeds its limit')
    }
  }

  await walk(root, '')
  entries.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  return { entries, fileCount, totalBytes }
}
