import { describe, expect, it } from 'vitest'
import { createWorkspaceSnapshotManifestFromTree, enumerateWorkspaceTree, type VercelWorkspaceFileStat, type WorkspaceTreeEnumeration } from '../src/bundles/sandbox-vercel/workspace-filesystem.js'
import type { WorkspaceTransferLimits } from '../src/architecture/contracts.js'

const limits: WorkspaceTransferLimits = {
  maxFiles: 10,
  maxEntries: 20,
  maxFileBytes: 1_024,
  maxTotalBytes: 4_096,
  chunkBytes: 256,
}

function stat(kind: 'file' | 'directory' | 'symlink' | 'special', size = 0, nlink = 1): VercelWorkspaceFileStat {
  return {
    size,
    mode: kind === 'directory' ? 0o40755 : 0o100644,
    nlink,
    isFile: () => kind === 'file',
    isDirectory: () => kind === 'directory',
    isSymbolicLink: () => kind === 'symlink',
  }
}

function filesystem(tree: Record<string, readonly string[]>, stats: Record<string, VercelWorkspaceFileStat>, realpaths: Record<string, string> = {}) {
  return {
    async realpath(path: string) { return realpaths[path] ?? path },
    async readdir(path: string) { return (tree[path] ?? []).map((name) => ({ name })) },
    async lstat(path: string) {
      const value = stats[path]
      if (!value) throw new Error(`missing fixture path: ${path}`)
      return value
    },
  }
}

describe('Vercel workspace filesystem enumeration', () => {
  it('builds a sorted content-hashed manifest from bounded metadata', async () => {
    const tree: WorkspaceTreeEnumeration = {
      entries: [
        { path: 'src', kind: 'directory', sizeBytes: 0, mode: 0o755 },
        { path: 'src/a.txt', kind: 'file', sizeBytes: 3, mode: 0o644 },
        { path: 'src/b.bin', kind: 'file', sizeBytes: 2, mode: 0o600 },
      ],
      fileCount: 2,
      totalBytes: 5,
    }
    const hashed: string[] = []
    const manifest = await createWorkspaceSnapshotManifestFromTree({
      snapshotId: 'snapshot-1',
      projectId: 'project-1',
      taskId: 'task-1',
      createdAt: '2026-12-01T00:00:00.000Z',
      tree,
      limits,
      async hashFile(entry) {
        hashed.push(entry.path)
        return entry.path.endsWith('a.txt') ? 'a'.repeat(64) : 'b'.repeat(64)
      },
    })
    expect(hashed).toEqual(['src/a.txt', 'src/b.bin'])
    expect(manifest.entries.map((entry) => entry.path)).toEqual(['src', 'src/a.txt', 'src/b.bin'])
    expect(manifest.totalBytes).toBe(5)
    expect(manifest.manifestSha256).toMatch(/^[a-f0-9]{64}$/)
  })

  it('rejects unsorted, secret-bearing, and inconsistent snapshot metadata before hashing', async () => {
    const hashFile = async () => 'a'.repeat(64)
    const base = {
      snapshotId: 'snapshot-2',
      projectId: 'project-1',
      taskId: 'task-1',
      createdAt: '2026-12-01T00:00:00.000Z',
      limits,
      hashFile,
    }
    const unsorted: WorkspaceTreeEnumeration = {
      entries: [
        { path: 'z.txt', kind: 'file', sizeBytes: 1, mode: 0o644 },
        { path: 'a.txt', kind: 'file', sizeBytes: 1, mode: 0o644 },
      ],
      fileCount: 2,
      totalBytes: 2,
    }
    await expect(createWorkspaceSnapshotManifestFromTree({ ...base, tree: unsorted })).rejects.toThrow(/metadata is not canonical/)
    const secret: WorkspaceTreeEnumeration = {
      entries: [{ path: '.env', kind: 'file', sizeBytes: 1, mode: 0o600 }],
      fileCount: 1,
      totalBytes: 1,
    }
    await expect(createWorkspaceSnapshotManifestFromTree({ ...base, tree: secret })).rejects.toThrow(/metadata is not canonical/)
    await expect(createWorkspaceSnapshotManifestFromTree({
      ...base,
      tree: { entries: [{ path: 'a.txt', kind: 'file', sizeBytes: 1, mode: 0o644 }], fileCount: 1, totalBytes: 2 },
    })).rejects.toThrow(/totals do not match/)
  })

  it('returns sorted metadata and enforces file and aggregate quotas', async () => {
    const fs = filesystem(
      { '/home/harness/workspace': ['z.txt', 'src'], '/home/harness/workspace/src': ['a.ts'] },
      {
        '/home/harness/workspace/src': stat('directory'),
        '/home/harness/workspace/src/a.ts': stat('file', 3),
        '/home/harness/workspace/z.txt': stat('file', 5),
      },
    )
    const result = await enumerateWorkspaceTree(fs, '/home/harness/workspace', limits)
    expect(result).toEqual({
      entries: [
        { path: 'src', kind: 'directory', sizeBytes: 0, mode: 0o755 },
        { path: 'src/a.ts', kind: 'file', sizeBytes: 3, mode: 0o644 },
        { path: 'z.txt', kind: 'file', sizeBytes: 5, mode: 0o644 },
      ],
      fileCount: 2,
      totalBytes: 8,
    })
  })

  it('rejects symbolic links before traversing or reading them', async () => {
    const fs = filesystem(
      { '/home/harness/workspace': ['link'] },
      { '/home/harness/workspace/link': stat('symlink') },
    )
    await expect(enumerateWorkspaceTree(fs, '/home/harness/workspace', limits)).rejects.toThrow(/symbolic links/)
  })

  it('rejects hard links that can alias protected files outside the workspace', async () => {
    const hardlink = filesystem(
      { '/home/harness/workspace': ['src.ts'] },
      { '/home/harness/workspace/src.ts': stat('file', 1, 2) },
    )
    await expect(enumerateWorkspaceTree(hardlink, '/home/harness/workspace', limits))
      .rejects.toThrow(/hard-linked files/)
  })

  it('rejects special files and paths covered by secret policy', async () => {
    const special = filesystem(
      { '/home/harness/workspace': ['pipe'] },
      { '/home/harness/workspace/pipe': stat('special') },
    )
    await expect(enumerateWorkspaceTree(special, '/home/harness/workspace', limits)).rejects.toThrow(/special filesystem/)
    const secret = filesystem(
      { '/home/harness/workspace': ['.env'] },
      { '/home/harness/workspace/.env': stat('file', 1) },
    )
    await expect(enumerateWorkspaceTree(secret, '/home/harness/workspace', limits)).rejects.toThrow(/secret-bearing/)
  })

  it('rejects resolved paths outside the workspace root', async () => {
    const fs = filesystem(
      { '/home/harness/workspace': ['escape.txt'] },
      { '/home/harness/workspace/escape.txt': stat('file', 1) },
      { '/home/harness/workspace/escape.txt': '/etc/passwd' },
    )
    await expect(enumerateWorkspaceTree(fs, '/home/harness/workspace', limits)).rejects.toThrow(/outside the workspace/)
  })

  it('rejects per-file, aggregate, and entry-count quota violations', async () => {
    const tooLarge = filesystem(
      { '/home/harness/workspace': ['large.bin'] },
      { '/home/harness/workspace/large.bin': stat('file', 1_025) },
    )
    await expect(enumerateWorkspaceTree(tooLarge, '/home/harness/workspace', limits)).rejects.toThrow(/file size/)
    const tooMany = filesystem(
      { '/home/harness/workspace': ['a', 'b'] },
      { '/home/harness/workspace/a': stat('file', 1), '/home/harness/workspace/b': stat('file', 1) },
    )
    await expect(enumerateWorkspaceTree(tooMany, '/home/harness/workspace', { ...limits, maxFiles: 1 })).rejects.toThrow(/quota/)
  })

  it('rejects an oversized directory before inspecting individual entry names', async () => {
    const children = Array.from({ length: 3 }, () => ({
      get name(): string { throw new Error('entry name should not be inspected after quota failure') },
    }))
    const oversized = {
      async realpath(path: string) { return path },
      async readdir() { return children },
      async lstat() { return stat('file', 1) },
    }
    await expect(enumerateWorkspaceTree(oversized, '/home/harness/workspace', {
      ...limits, maxEntries: 2, maxFiles: 1,
    })).rejects.toThrow(/entry count/)
  })

  it('rejects ASCII control characters before per-entry metadata calls', async () => {
    let lstatCalls = 0
    const fs = {
      async readdir() { return [{ name: 'line\\nfeed' }] },
      async lstat() { lstatCalls++; return stat('file') },
      async realpath(path: string) { return path },
    }
    await expect(enumerateWorkspaceTree(fs, '/workspace', limits)).rejects.toThrow(/invalid directory entry/)
    expect(lstatCalls).toBe(0)
  })

  it('rejects duplicate and case-colliding names returned by the provider', async () => {
    const duplicate = {
      async realpath(path: string) { return path },
      async readdir() { return [{ name: 'Readme.md' }, { name: 'README.md' }] },
      async lstat() { return stat('file', 1) },
    }
    await expect(enumerateWorkspaceTree(duplicate, '/home/harness/workspace', limits)).rejects.toThrow(/case-colliding/)
  })

  it('rejects malformed filesystem metadata before accepting an entry', async () => {
    const malformed = {
      async realpath(path: string) { return path },
      async readdir() { return [{ name: 'file.txt' }] },
      async lstat() { return { ...stat('file', 1), mode: Number.NaN } },
    }
    await expect(enumerateWorkspaceTree(malformed, '/home/harness/workspace', limits)).rejects.toThrow(/invalid filesystem metadata/)
  })

  it('enforces aggregate byte and total-entry limits', async () => {
    const files = filesystem(
      { '/home/harness/workspace': ['a.txt', 'b.txt'] },
      { '/home/harness/workspace/a.txt': stat('file', 3), '/home/harness/workspace/b.txt': stat('file', 3) },
    )
    await expect(enumerateWorkspaceTree(files, '/home/harness/workspace', { ...limits, maxFileBytes: 5, maxTotalBytes: 5, chunkBytes: 3 })).rejects.toThrow(/quota/)
    const directories = filesystem(
      { '/home/harness/workspace': ['a', 'b'] },
      { '/home/harness/workspace/a': stat('directory'), '/home/harness/workspace/b': stat('directory') },
    )
    await expect(enumerateWorkspaceTree(directories, '/home/harness/workspace', {
      ...limits, maxFiles: 1, maxEntries: 1,
    })).rejects.toThrow(/entry count/)
  })

  it('honors cancellation during traversal', async () => {
    const controller = new AbortController()
    controller.abort()
    const fs = filesystem({ '/home/harness/workspace': ['file'] }, { '/home/harness/workspace/file': stat('file', 1) })
    await expect(enumerateWorkspaceTree(fs, '/home/harness/workspace', limits, controller.signal)).rejects.toThrow()
  })
})
