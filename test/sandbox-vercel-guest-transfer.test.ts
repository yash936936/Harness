import { createHash } from 'node:crypto'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, chmodSync, symlinkSync, linkSync, writeFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable, Writable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import {
  runGuestWorkspaceRead,
  runGuestWorkspaceWrite,
  runGuestWorkspaceInstall,
  runGuestWorkspaceDelete,
} from '../src/bundles/sandbox-vercel/guest-transfer.js'
import {
  createWorkspaceTransferFileFromLogs,
  startWorkspaceTransferReadCommand,
  startWorkspaceTransferStagingWriter,
  writeWorkspaceTransferFileToStdin,
  type WorkspaceReadCommand,
  type WorkspaceTransferRemoteUser,
} from '../src/bundles/sandbox-vercel/transfer-streams.js'

const limits = {
  maxFiles: 10,
  maxEntries: 20,
  maxFileBytes: 1_024,
  maxTotalBytes: 2_048,
  chunkBytes: 7,
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function temporaryDirectory(): string {
  return mkdtempSync(join(tmpdir(), 'harness-workspace-transfer-'))
}

async function readGuestFile(root: string, path: string, bytes: Buffer, chunkBytes = 7): Promise<Buffer> {
  const output = new PassThrough()
  const outputChunks: Buffer[] = []
  output.on('data', (chunk: Buffer) => outputChunks.push(Buffer.from(chunk)))
  await runGuestWorkspaceRead(fs, crypto, output, [
    root,
    path,
    String(bytes.byteLength),
    sha256(bytes),
    String(limits.maxFileBytes),
    String(chunkBytes),
  ])
  output.end()
  return Buffer.from(Buffer.concat(outputChunks).toString('utf8'), 'base64')
}

describe('guest no-follow workspace transfer helpers', () => {
  it.skipIf(process.platform !== 'linux')('streams a regular file with bounded base64 output', async () => {
    const temp = temporaryDirectory()
    try {
      const workspace = join(temp, 'workspace')
      mkdirSync(join(workspace, 'nested'), { recursive: true })
      const bytes = Buffer.from([0, 1, 2, 3, 254, 255, 10, 13, 0, 42, 99])
      writeFileSync(join(workspace, 'nested', 'file.bin'), bytes)
      expect(await readGuestFile(workspace, 'nested/file.bin', bytes, 2)).toEqual(bytes)
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform !== 'linux')('computes a file digest without retaining its base64 output', async () => {
    const temp = temporaryDirectory()
    try {
      const workspace = join(temp, 'workspace')
      mkdirSync(workspace)
      const bytes = Buffer.from([0, 1, 2, 255, 254, 253])
      writeFileSync(join(workspace, 'binary.bin'), bytes)
      const sink = new Writable({ write(_chunk, _encoding, callback) { callback() } })
      const digest = await runGuestWorkspaceRead(fs, crypto, sink, [
        workspace, 'binary.bin', String(bytes.length), '-', String(limits.maxFileBytes), '3',
      ])
      expect(digest).toBe(sha256(bytes))
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform !== 'linux')('rejects a file whose mode differs from enumerated metadata', async () => {
    const temp = temporaryDirectory()
    try {
      const workspace = join(temp, 'workspace')
      mkdirSync(workspace)
      const filePath = join(workspace, 'mode.bin')
      const bytes = Buffer.from('mode binding')
      writeFileSync(filePath, bytes)
      chmodSync(filePath, 0o644)
      await expect(runGuestWorkspaceRead(fs, crypto, new PassThrough(), [
        workspace, 'mode.bin', String(bytes.length), '-', String(limits.maxFileBytes), '7', String(0o600),
      ])).rejects.toThrow(/metadata changed or is not transferable/)
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform !== 'linux')('rejects traversal and control characters before opening guest paths', async () => {
    const temp = temporaryDirectory()
    try {
      const workspace = join(temp, 'workspace')
      mkdirSync(workspace)
      const bytes = Buffer.from('path validation')
      const rejectRead = (path: string) => runGuestWorkspaceRead(fs, crypto, new PassThrough(), [
        workspace, path, String(bytes.length), sha256(bytes), String(limits.maxFileBytes), '7',
      ])
      await expect(rejectRead('../outside')).rejects.toThrow(/invalid relative path/)
      await expect(rejectRead('nested/\0file')).rejects.toThrow(/invalid relative path/)
      await expect(rejectRead('nested/\u001ffile')).rejects.toThrow(/invalid relative path/)
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform !== 'linux')('rejects root, parent, and leaf symlinks plus hard-linked files', async () => {
    const temp = temporaryDirectory()
    try {
      const workspace = join(temp, 'workspace')
      const outside = join(temp, 'outside')
      mkdirSync(workspace)
      mkdirSync(outside)
      const bytes = Buffer.from('private-data')
      writeFileSync(join(outside, 'file'), bytes)
      symlinkSync(outside, join(workspace, 'linked-parent'), 'dir')
      symlinkSync(join(outside, 'file'), join(workspace, 'linked-file'))
      linkSync(join(outside, 'file'), join(workspace, 'hard-link'))

      const rejectRead = (root: string, path: string) => {
        const output = new PassThrough()
        return runGuestWorkspaceRead(fs, crypto, output, [
          root, path, String(bytes.length), sha256(bytes), String(limits.maxFileBytes), '7',
        ])
      }
      const rootLink = join(temp, 'workspace-link')
      symlinkSync(workspace, rootLink, 'dir')
      await expect(rejectRead(rootLink, 'linked-file')).rejects.toThrow()
      await expect(rejectRead(workspace, 'linked-parent/file')).rejects.toThrow()
      await expect(rejectRead(workspace, 'linked-file')).rejects.toThrow()
      await expect(rejectRead(workspace, 'hard-link')).rejects.toThrow()
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform !== 'linux')('rejects a parent directory replaced by a symlink during a read', async () => {
    const temp = temporaryDirectory()
    try {
      const workspace = join(temp, 'workspace')
      const parent = join(workspace, 'nested')
      const outside = join(temp, 'outside')
      mkdirSync(parent, { recursive: true })
      mkdirSync(outside)
      const bytes = Buffer.from('stable bytes')
      writeFileSync(join(parent, 'file.bin'), bytes)
      writeFileSync(join(outside, 'file.bin'), bytes)
      let swapped = false
      const guardedFs = new Proxy(fs, {
        get(target, property) {
          if (property === 'readSync') {
            return (...args: Parameters<typeof fs.readSync>) => {
              const result = target.readSync(...args)
              if (!swapped) {
                swapped = true
                renameSync(parent, join(workspace, 'nested-old'))
                symlinkSync(outside, parent, 'dir')
              }
              return result
            }
          }
          return Reflect.get(target, property, target)
        },
      }) as typeof fs
      const output = new PassThrough()
      await expect(runGuestWorkspaceRead(guardedFs, crypto, output, [
        workspace, 'nested/file.bin', String(bytes.length), sha256(bytes),
        String(limits.maxFileBytes), '7',
      ])).rejects.toThrow()
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform !== 'linux')('rejects a workspace root replaced during a read', async () => {
    const temp = temporaryDirectory()
    try {
      const workspace = join(temp, 'workspace')
      const outside = join(temp, 'outside')
      mkdirSync(workspace)
      mkdirSync(outside)
      const bytes = Buffer.from('root replacement')
      writeFileSync(join(workspace, 'file.bin'), bytes)
      writeFileSync(join(outside, 'file.bin'), bytes)
      let swapped = false
      const guardedFs = new Proxy(fs, {
        get(target, property) {
          if (property === 'readSync') {
            return (...args: Parameters<typeof fs.readSync>) => {
              const result = target.readSync(...args)
              if (!swapped) {
                swapped = true
                renameSync(workspace, join(temp, 'workspace-old'))
                symlinkSync(outside, workspace, 'dir')
              }
              return result
            }
          }
          return Reflect.get(target, property, target)
        },
      }) as typeof fs
      await expect(runGuestWorkspaceRead(guardedFs, crypto, new PassThrough(), [
        workspace, 'file.bin', String(bytes.length), '-', String(limits.maxFileBytes), '7',
      ])).rejects.toThrow()
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform !== 'linux')('writes a verified file into private staging without replacing an existing target', async () => {
    const temp = temporaryDirectory()
    try {
      const bytes = Buffer.from('streamed workspace bytes')
      const stagingPath = 'workspace-1/transfer-1/file-1'
      const args = [
        temp, stagingPath, String(bytes.length), sha256(bytes),
        String(limits.maxFileBytes), '5',
      ]
      await runGuestWorkspaceWrite(fs, crypto, Readable.from([
        bytes.subarray(0, 4), bytes.subarray(4, 13), bytes.subarray(13),
      ]), args)
      const staged = join(temp, '.harness-transfer', ...stagingPath.split('/'))
      expect(readFileSync(staged)).toEqual(bytes)
      expect(statSync(staged).mode & 0o777).toBe(0o600)
      expect(statSync(join(temp, '.harness-transfer')).mode & 0o777).toBe(0o700)

      await expect(runGuestWorkspaceWrite(fs, crypto, Readable.from([Buffer.from('other')]), [
        temp, stagingPath, String(5), sha256(Buffer.from('other')),
        String(limits.maxFileBytes), '5',
      ])).rejects.toThrow(/already exists/)
      expect(readFileSync(staged)).toEqual(bytes)
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })


  it.skipIf(process.platform !== 'linux')('installs a verified staged file without following destination symlinks', async () => {
    const temp = temporaryDirectory()
    try {
      const workspace = join(temp, 'workspace')
      mkdirSync(workspace)
      const bytes = Buffer.from('verified staged install')
      const stagingPath = 'upload-1'
      await runGuestWorkspaceWrite(fs, crypto, Readable.from([bytes]), [
        temp, stagingPath, String(bytes.length), sha256(bytes), String(limits.maxFileBytes), '7',
      ])
      await runGuestWorkspaceInstall(fs, crypto, [
        temp, stagingPath, 'src/nested/file.txt', String(bytes.length), sha256(bytes), String(0o644), 'create',
      ])
      const installed = join(workspace, 'src', 'nested', 'file.txt')
      expect(readFileSync(installed)).toEqual(bytes)
      expect(statSync(installed).mode & 0o777).toBe(0o644)
      expect(fs.existsSync(join(temp, '.harness-transfer', stagingPath))).toBe(false)
      await runGuestWorkspaceWrite(fs, crypto, Readable.from([bytes]), [
        temp, stagingPath, String(bytes.length), sha256(bytes), String(limits.maxFileBytes), '7',
      ])
      await expect(runGuestWorkspaceInstall(fs, crypto, [
        temp, stagingPath, 'src/nested/file.txt', String(bytes.length), sha256(bytes), String(0o644), 'create',
      ])).rejects.toThrow()
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform !== 'linux')('rejects staged installs through a symlinked workspace parent', async () => {
    const temp = temporaryDirectory()
    const outside = temporaryDirectory()
    try {
      mkdirSync(join(temp, 'workspace'))
      mkdirSync(outside)
      symlinkSync(outside, join(temp, 'workspace', 'linked'), 'dir')
      const bytes = Buffer.from('must not escape')
      const stagingPath = 'upload-2'
      await runGuestWorkspaceWrite(fs, crypto, Readable.from([bytes]), [
        temp, stagingPath, String(bytes.length), sha256(bytes), String(limits.maxFileBytes), '7',
      ])
      await expect(runGuestWorkspaceInstall(fs, crypto, [
        temp, stagingPath, 'linked/escaped.txt', String(bytes.length), sha256(bytes), String(0o644),
      ])).rejects.toThrow()
      expect(fs.existsSync(join(outside, 'escaped.txt'))).toBe(false)
    } finally {
      rmSync(temp, { recursive: true, force: true })
      rmSync(outside, { recursive: true, force: true })
    }
  })


  it.skipIf(process.platform !== 'linux')('deletes only a regular file whose base digest still matches', async () => {
    const temp = temporaryDirectory()
    try {
      const workspace = join(temp, 'workspace')
      mkdirSync(join(workspace, 'src'), { recursive: true })
      const bytes = Buffer.from('base version')
      const path = join(workspace, 'src', 'file.txt')
      writeFileSync(path, bytes)
      await expect(runGuestWorkspaceDelete(fs, crypto, [temp, 'src/file.txt', '0'.repeat(64)]))
        .rejects.toThrow(/base digest conflict/)
      expect(readFileSync(path)).toEqual(bytes)
      await runGuestWorkspaceDelete(fs, crypto, [temp, 'src/file.txt', sha256(bytes)])
      expect(fs.existsSync(path)).toBe(false)
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform !== 'linux')('removes incomplete staging data when size or digest validation fails', async () => {
    const temp = temporaryDirectory()
    const stagingPath = 'workspace-2/transfer-2/file-2'
    try {
      const bytes = Buffer.from('incorrect digest')
      await expect(runGuestWorkspaceWrite(fs, crypto, Readable.from([bytes]), [
        temp, stagingPath, String(bytes.length), '0'.repeat(64),
        String(limits.maxFileBytes), '7',
      ])).rejects.toThrow(/SHA-256/)
      const stagingRoot = join(temp, '.harness-transfer')
      expect(fs.readdirSync(join(stagingRoot, 'workspace-2', 'transfer-2'))).toHaveLength(0)
    } finally {
      rmSync(temp, { recursive: true, force: true })
    }
  })

  it.skipIf(process.platform !== 'linux')('rejects a symlinked staging root', async () => {
    const temp = temporaryDirectory()
    const outside = temporaryDirectory()
    try {
      symlinkSync(outside, join(temp, '.harness-transfer'), 'dir')
      const bytes = Buffer.from('no escape')
      await expect(runGuestWorkspaceWrite(fs, crypto, Readable.from([bytes]), [
        temp, 'workspace-3/transfer-3/file-3', String(bytes.length), sha256(bytes),
        String(limits.maxFileBytes), '7',
      ])).rejects.toThrow()
      expect(fs.readdirSync(outside)).toHaveLength(0)
    } finally {
      rmSync(temp, { recursive: true, force: true })
      rmSync(outside, { recursive: true, force: true })
    }
  })
})

describe('bounded workspace transfer log reader', () => {
  function command(logs: Array<{ stream: 'stdout' | 'stderr'; data: string }>, exitCode = 0) {
    let killed = 0
    let waited = 0
    const fake: WorkspaceReadCommand = {
      async *logs() {
        for (const log of logs) yield log
      },
      async wait() {
        waited += 1
        return { exitCode }
      },
      async kill() {
        killed += 1
      },
    }
    return { fake, killed: () => killed, waited: () => waited }
  }

  it('decodes arbitrary log boundaries into contiguous bounded chunks and starts lazily', async () => {
    const bytes = Buffer.from(Array.from({ length: 61 }, (_, index) => index))
    const encoded = bytes.toString('base64')
    const logs = encoded.match(/.{1,5}/g)!.map((data) => ({ stream: 'stdout' as const, data }))
    const fake = command(logs)
    let starts = 0
    const file = createWorkspaceTransferFileFromLogs({
      path: 'src/file.bin',
      sizeBytes: bytes.length,
      sha256: sha256(bytes),
      limits,
      startCommand: async () => {
        starts += 1
        return fake.fake
      },
    })
    expect(starts).toBe(0)
    const chunks = []
    for await (const chunk of file.chunks) chunks.push(chunk)
    expect(starts).toBe(1)
    let expectedOffset = 0
    for (const chunk of chunks) {
      expect(chunk.offset).toBe(expectedOffset)
      expect(chunk.bytes.byteLength).toBeLessThanOrEqual(limits.chunkBytes)
      expectedOffset += chunk.bytes.byteLength
    }
    expect(expectedOffset).toBe(bytes.byteLength)
    expect(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk.bytes)))).toEqual(bytes)
    expect(fake.waited()).toBe(1)
    expect(fake.killed()).toBe(0)
  })

  it('rejects truncated, oversized, corrupt, and nonzero-exit streams', async () => {
    const bytes = Buffer.from('bounded stream')
    const encoded = bytes.toString('base64')
    const cases = [
      { logs: [{ stream: 'stdout' as const, data: encoded.slice(0, -1) }], exitCode: 0, sha: sha256(bytes) },
      { logs: [{ stream: 'stdout' as const, data: encoded + 'AAAA' }], exitCode: 0, sha: sha256(bytes) },
      { logs: [{ stream: 'stdout' as const, data: encoded.replace(/[A-Za-z0-9+/]/, '!') }], exitCode: 0, sha: sha256(bytes) },
      { logs: [{ stream: 'stdout' as const, data: encoded }], exitCode: 1, sha: sha256(bytes) },
      { logs: [{ stream: 'stdout' as const, data: encoded }], exitCode: 0, sha: '0'.repeat(64) },
    ]
    for (const item of cases) {
      const fake = command(item.logs, item.exitCode)
      const file = createWorkspaceTransferFileFromLogs({
        path: 'src/file.bin',
        sizeBytes: bytes.length,
        sha256: item.sha,
        limits,
        startCommand: async () => fake.fake,
      })
      await expect(async () => {
        for await (const _chunk of file.chunks) { /* consume to verify the trailer */ }
      }).rejects.toThrow()
    }
  })

  it('splits decoded data to the configured one- or two-byte chunk limit', async () => {
    const bytes = Buffer.from([0, 1, 2, 3, 4, 5, 6])
    const smallLimits = { ...limits, chunkBytes: 2 }
    const fake = command([{ stream: 'stdout', data: bytes.toString('base64') }])
    const file = createWorkspaceTransferFileFromLogs({
      path: 'src/small.bin',
      sizeBytes: bytes.length,
      sha256: sha256(bytes),
      limits: smallLimits,
      startCommand: async () => fake.fake,
    })
    const output: Buffer[] = []
    for await (const chunk of file.chunks) {
      expect(chunk.bytes.byteLength).toBeLessThanOrEqual(2)
      output.push(Buffer.from(chunk.bytes))
    }
    expect(Buffer.concat(output)).toEqual(bytes)
  })

  it('terminates an already-started writer when upload metadata validation fails', async () => {
    let killed = 0
    let closed = 0
    let waited = 0
    const fake = {
      async writeStdin() {},
      async closeStdin() { closed += 1 },
      async wait() { waited += 1; return { exitCode: 0 } },
      async kill() { killed += 1 },
    }
    const invalidFile = {
      path: '.env',
      sizeBytes: 0,
      sha256: sha256(new Uint8Array()),
      chunks: { async *[Symbol.asyncIterator]() {} },
    }
    await expect(writeWorkspaceTransferFileToStdin(invalidFile, fake, limits)).rejects.toThrow()
    expect(killed).toBe(1)
    expect(closed).toBe(1)
    expect(waited).toBe(1)
  })

  it('kills the remote reader when the consumer stops before EOF', async () => {
    const bytes = Buffer.from('this is a larger file than one small chunk')
    const encoded = bytes.toString('base64')
    const fake = command([{ stream: 'stdout', data: encoded }])
    const file = createWorkspaceTransferFileFromLogs({
      path: 'src/file.bin',
      sizeBytes: bytes.length,
      sha256: sha256(bytes),
      limits,
      startCommand: async () => fake.fake,
    })
    for await (const _chunk of file.chunks) break
    expect(fake.killed()).toBe(1)
    expect(fake.waited()).toBe(1)
  })

  it('starts remote commands with fixed node scripts and validated arguments', async () => {
    const bytes = Buffer.from('start command')
    let readOptions: Record<string, unknown> | undefined
    let writeOptions: Record<string, unknown> | undefined
    const fake: WorkspaceReadCommand & { writeStdin(data: Uint8Array): Promise<void>; closeStdin(): Promise<void> } = {
      async *logs() { yield { stream: 'stdout', data: bytes.toString('base64') } },
      async wait() { return { exitCode: 0 } },
      async kill() {},
      async writeStdin() {},
      async closeStdin() {},
    }
    const user: WorkspaceTransferRemoteUser = {
      homeDir: '/home/harness',
      async runCommand(options) {
        if (options.stdin) writeOptions = options
        else readOptions = options
        return fake
      },
    }
    await startWorkspaceTransferReadCommand(user, { path: 'src/file.bin', sizeBytes: bytes.length, sha256: sha256(bytes) }, limits)
    expect(readOptions?.cmd).toBe('node')
    expect(readOptions?.cwd).toBe('/home/harness')
    expect((readOptions?.args as string[])[0]).toBe('-e')
    expect((readOptions?.args as string[])[1]).toContain('O_NOFOLLOW')

    const isolatedUser: WorkspaceTransferRemoteUser = {
      ...user,
      homeDir: '/home/harness',
    }
    const writer = await startWorkspaceTransferStagingWriter(isolatedUser, {
      stagingPath: 'workspace-1/transfer-1/file-1',
      sizeBytes: bytes.length,
      sha256: sha256(bytes),
    }, limits)
    expect(writer).toBe(fake)
    expect(writeOptions?.stdin).toBe(true)
    expect(writeOptions?.cwd).toBe('/home/harness')
    expect((writeOptions?.args as string[])[1]).toContain('O_EXCL')
    expect((writeOptions?.args as string[])[2]).toBe('/home/harness')
  })
})
