import { createHash } from 'node:crypto'
import * as fs from 'node:fs'
import { mkdtemp, mkdir, writeFile, lstat, rm, symlink, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BoundedBase64Decoder, WorkspaceFindRecordParser, createWorkspaceTransferReadFile, hashWorkspaceTransferFile, writeWorkspaceTransferFileToStdin, type WorkspaceRemoteEntry, type WorkspaceStdinCommand, type WorkspaceTransferRemoteUser } from '../src/bundles/sandbox-vercel/transfer-streams.js'
import type { WorkspaceTransferFile, WorkspaceTransferLimits } from '../src/architecture/contracts.js'
import { runGuestWorkspaceCleanupStaging } from '../src/bundles/sandbox-vercel/guest-transfer.js'

const nul = String.fromCharCode(0)
const supportsNoFollowDirectories = fs.constants.O_NOFOLLOW !== undefined && fs.constants.O_DIRECTORY !== undefined
const record = (kind: string, size: string, mode: string, path: string, nlink = kind === 'f' ? '1' : '2') =>
  [kind, size, mode, nlink, path, ''].join(nul)

const limits: WorkspaceTransferLimits = {
  maxFiles: 10,
  maxEntries: 20,
  maxFileBytes: 1_024,
  maxTotalBytes: 4_096,
  chunkBytes: 256,
}

describe('bounded Vercel workspace transfer streams', () => {
  it('rejects remote Base64 reader chunks smaller than three bytes before starting a command', () => {
    let started = false
    const user: WorkspaceTransferRemoteUser = {
      homeDir: '/home/harness',
      async runCommand() {
        started = true
        throw new Error('must not start')
      },
    }
    expect(() => createWorkspaceTransferReadFile(user, {
      path: 'src/file.bin',
      sizeBytes: 0,
      sha256: '0'.repeat(64),
    }, { ...limits, chunkBytes: 2 })).toThrow(/at least 3/)
    expect(started).toBe(false)
  })

  it.skipIf(!supportsNoFollowDirectories)('removes an empty private staging directory before snapshot publication', async () => {
    const home = await mkdtemp(join(tmpdir(), 'workspace-stage-clean-'))
    try {
      await mkdir(join(home, '.harness-transfer'), { mode: 0o700 })
      await runGuestWorkspaceCleanupStaging(fs, [home])
      await expect(lstat(join(home, '.harness-transfer'))).rejects.toMatchObject({ code: 'ENOENT' })
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it.skipIf(!supportsNoFollowDirectories)('fails closed and preserves leftover staged files instead of snapshotting them', async () => {
    const home = await mkdtemp(join(tmpdir(), 'workspace-stage-leftover-'))
    const staging = join(home, '.harness-transfer')
    try {
      await mkdir(staging, { mode: 0o700 })
      await writeFile(join(staging, 'unconsumed-upload'), 'must-not-enter-snapshot')
      await expect(runGuestWorkspaceCleanupStaging(fs, [home])).rejects.toThrow()
      await expect(readdir(staging)).resolves.toEqual(['unconsumed-upload'])
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })

  it.skipIf(!supportsNoFollowDirectories)('does not follow a staging-directory symlink during cleanup', async () => {
    const home = await mkdtemp(join(tmpdir(), 'workspace-stage-link-'))
    const outside = await mkdtemp(join(tmpdir(), 'workspace-stage-outside-'))
    try {
      await symlink(outside, join(home, '.harness-transfer'))
      await expect(runGuestWorkspaceCleanupStaging(fs, [home])).rejects.toThrow()
      await expect(readdir(outside)).resolves.toEqual([])
    } finally {
      await rm(home, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('hashes remote files with a no-follow guest script and digest-only output', async () => {
    const digest = 'a'.repeat(64)
    let options: Record<string, unknown> | undefined
    const user: WorkspaceTransferRemoteUser = {
      homeDir: '/home/harness',
      async runCommand(value) {
        options = value
        return {
          async *logs() { yield { stream: 'stdout', data: digest + '\n' } },
          async wait() { return { exitCode: 0 } },
          async kill() {},
        }
      },
    }
    await expect(hashWorkspaceTransferFile(user, { path: 'src/file.bin', sizeBytes: 17, mode: 0o644 }, limits)).resolves.toBe(digest)
    expect(options?.cmd).toBe('node')
    expect(options?.cwd).toBe('/home/harness')
    expect((options?.args as string[])[1]).toContain('O_NOFOLLOW')
    expect((options?.args as string[])[5]).toBe('-')
    expect((options?.args as string[])[6]).toBe(String(0o644))
  })

  it('rejects secret paths before starting a remote hash command', async () => {
    let started = false
    const user: WorkspaceTransferRemoteUser = {
      homeDir: '/home/harness',
      async runCommand() { started = true; throw new Error('must not start') },
    }
    await expect(hashWorkspaceTransferFile(user, { path: '.env', sizeBytes: 0, mode: 0o600 }, limits)).rejects.toThrow(/hash path is not allowed/)
    expect(started).toBe(false)
  })

  it('enforces hard ceilings when constructing stream parsers', () => {
    expect(() => new WorkspaceFindRecordParser(100_001)).toThrow(/maxEntries/)
    expect(() => new BoundedBase64Decoder(1_048_577, 10)).toThrow(/invalid base64 decoder limits/)
    expect(() => new BoundedBase64Decoder(3, 536_870_913)).toThrow(/invalid base64 decoder limits/)
  })

  it('parses NUL-delimited metadata across arbitrary log boundaries', () => {
    const parser = new WorkspaceFindRecordParser(3)
    const entries: unknown[] = []
    const output = record('f', '5', '644', 'src/a file.txt') +
      record('d', '0', '755', 'src')
    for (let offset = 0; offset < output.length; offset += 3) {
      parser.push(output.slice(offset, offset + 3), (entry) => entries.push(entry))
    }
    parser.finish()
    expect(entries).toEqual([
      { path: 'src/a file.txt', kind: 'file', sizeBytes: 5, mode: 0o644 },
      { path: 'src', kind: 'directory', sizeBytes: 0, mode: 0o755 },
    ])
  })

  it('rejects links, special files, secret paths, privileged modes, and oversized enumeration', () => {
    const parse = (value: string, maxEntries = 10): WorkspaceRemoteEntry[] => {
      const parser = new WorkspaceFindRecordParser(maxEntries)
      const entries: WorkspaceRemoteEntry[] = []
      parser.push(value, (entry) => entries.push(entry))
      parser.finish()
      return entries
    }
    expect(() => parse(record('l', '1', '777', 'link'))).toThrow(/symlinks and special files/)
    expect(() => parse(record('f', '1', '4755', 'setuid'))).toThrow(/privileged remote file mode/)
    expect(parse(record('f', '1', '0', 'zero-mode'))[0]?.mode).toBe(0)
    expect(parse(record('f', '1', '0000', 'padded-zero-mode'))[0]?.mode).toBe(0)
    expect(() => parse(record('d', 'not-size', '755', 'directory'))).toThrow(/invalid remote file size/)
    expect(parse(record('d', '4096', '755', 'directory'))[0]?.sizeBytes).toBe(0)
    expect(() => parse(record('f', '1', '600', '.env.local'))).toThrow(/remote path is not allowed/)
    expect(() => parse(record('f', '1', '600', 'bad\uFFFDname'))).toThrow(/remote path is not allowed/)
    expect(() => parse(record('f', '1', '600', 'line\\nfeed'))).toThrow(/remote path is not allowed/)
    expect(() => parse(record('f', '1', '600', 'tab\\tname'))).toThrow(/remote path is not allowed/)
    expect(() => parse(record('f', '1', '600', 'delete\\u007f'))).toThrow(/remote path is not allowed/)
    expect(() => parse(record('f', '1', '600', 'a') + record('f', '1', '600', 'b'), 1)).toThrow(/entry count/)
    expect(() => parse('f' + nul + '1')).toThrow(/truncated record/)
    const unsorted = new WorkspaceFindRecordParser(10)
    const entries: Array<{ path: string }> = []
    unsorted.push(record('f', '1', '600', 'b') + record('f', '1', '600', 'a'), (entry) => entries.push(entry))
    unsorted.finish()
    entries.sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0)
    expect(entries.map((entry) => entry.path)).toEqual(['a', 'b'])
    expect(() => parse(record('f', '1', '600', 'hardlink', '2'))).toThrow(/hard-linked files/)

    expect(() => parse(record('f', '1', '600', 'a') + record('f', '1', '600', 'a/child'))).toThrow(/file path is also used as a directory/)
    expect(() => parse(record('f', '1', '600', 'a/child') + record('f', '1', '600', 'a'))).toThrow(/file path is also used as a directory/)
    expect(() => parse(record('d', '0', '755', 'Src') + record('f', '1', '600', 'src/file'))).toThrow(/case-insensitive collision/)
    expect(() => parse(record('f', '1', '600', 'missing/file'))).toThrow(/missing its parent directory/)
    expect(() => parse(record('d', '0', '755', 'src') + record('f', '1', '600', 'src/nested/file'))).toThrow(/missing its parent directory/)
  })

  it('decodes base64 incrementally into chunks no larger than the configured byte limit', () => {
    const source = Buffer.from(Array.from({ length: 4_097 }, (_, index) => (index * 37) % 256))
    const encoded = source.toString('base64')
    const decoder = new BoundedBase64Decoder(31, source.byteLength)
    const chunks: Uint8Array[] = []
    for (let offset = 0; offset < encoded.length; offset += 17) {
      decoder.push(encoded.slice(offset, offset + 17), (chunk) => chunks.push(chunk))
    }
    decoder.finish((chunk) => chunks.push(chunk))
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.every((chunk) => chunk.byteLength <= 31)).toBe(true)
    expect(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)))).toEqual(source)
    expect(decoder.bytesDecoded).toBe(source.byteLength)
  })

  it('handles empty files and rejects malformed, truncated, or over-limit streams', () => {
    const empty = new BoundedBase64Decoder(12, 0)
    expect(() => empty.finish(() => { throw new Error('empty stream emitted bytes') })).not.toThrow()
    expect(empty.bytesDecoded).toBe(0)

    const malformed = new BoundedBase64Decoder(12, 100)
    expect(() => malformed.push('%%%=', () => {})).toThrow(/invalid characters/)

    const truncated = new BoundedBase64Decoder(12, 100)
    truncated.push('YWJjZ', () => {})
    expect(() => truncated.finish(() => {})).toThrow(/truncated/)

    const oversized = new BoundedBase64Decoder(12, 2)
    oversized.push('YWJj', () => {})
    expect(() => oversized.finish(() => {})).toThrow(/exceed the configured limit/)

    const nonCanonical = new BoundedBase64Decoder(12, 100)
    nonCanonical.push('YR==', () => {})
    expect(() => nonCanonical.finish(() => {})).toThrow(/not canonical/)
  })
})


describe('bounded workspace stdin uploads', () => {
  const limits: WorkspaceTransferLimits = {
    maxFiles: 4,
    maxEntries: 8,
    maxFileBytes: 64,
    maxTotalBytes: 128,
    chunkBytes: 8,
  }

  function file(path: string, source: Uint8Array, chunks?: readonly Uint8Array[]): WorkspaceTransferFile {
    const parts = chunks ?? (source.byteLength === 0 ? [] : [source])
    return {
      path,
      sizeBytes: source.byteLength,
      sha256: createHash('sha256').update(source).digest('hex'),
      chunks: (async function* () {
        let offset = 0
        for (const bytes of parts) {
          yield { offset, bytes }
          offset += bytes.byteLength
        }
      })(),
    }
  }

  function command(options: { failWrite?: boolean; exitCode?: number } = {}) {
    const writes: Uint8Array[] = []
    const calls: string[] = []
    const fake: WorkspaceStdinCommand = {
      async writeStdin(bytes) {
        calls.push('write')
        if (options.failWrite) throw new Error('stdin write failed')
        writes.push(new Uint8Array(bytes))
      },
      async closeStdin() { calls.push('close') },
      async wait() { calls.push('wait'); return { exitCode: options.exitCode ?? 0 } },
      async kill() { calls.push('kill') },
    }
    return { fake, writes, calls }
  }

  it('streams bounded chunks in order and closes stdin after digest verification', async () => {
    const source = Buffer.from('0123456789abcdef')
    const target = command()
    await writeWorkspaceTransferFileToStdin(
      file('src/data.bin', source, [source.subarray(0, 8), source.subarray(8)]),
      target.fake,
      limits,
    )
    expect(Buffer.concat(target.writes.map((part) => Buffer.from(part)))).toEqual(source)
    expect(target.calls).toEqual(['write', 'write', 'close', 'wait'])
  })

  it('rejects a digest mismatch and terminates the partial staging writer', async () => {
    const source = Buffer.from('payload')
    const target = command()
    const invalid = { ...file('src/data.bin', source), sha256: '0'.repeat(64) }
    await expect(writeWorkspaceTransferFileToStdin(invalid, target.fake, limits)).rejects.toThrow(/SHA-256 mismatch/)
    expect(target.calls).toContain('kill')
    expect(target.calls).toContain('wait')
    expect(target.calls).toContain('close')
  })

  it('rejects invalid chunk sizes and upload paths before sending bytes', async () => {
    const source = Buffer.from('payload')
    const oversized = file('src/data.bin', source, [Buffer.from('012345678')])
    const target = command()
    await expect(writeWorkspaceTransferFileToStdin(oversized, target.fake, limits)).rejects.toThrow(/chunk is empty or exceeds/)
    expect(target.calls).toEqual(['kill', 'close', 'wait'])
    const secret = command()
    await expect(writeWorkspaceTransferFileToStdin(file('.env', source), secret.fake, limits)).rejects.toThrow(/path is not allowed/)
    expect(secret.calls).toEqual(['kill', 'close', 'wait'])
  })

  it('fails when the remote writer exits unsuccessfully', async () => {
    const source = Buffer.from('payload')
    const target = command({ exitCode: 2 })
    await expect(writeWorkspaceTransferFileToStdin(file('src/data.bin', source), target.fake, limits)).rejects.toThrow(/exited with code 2/)
    expect(target.calls).toEqual(['write', 'close', 'wait'])
  })

  it('kills and waits for the writer when stdin transport fails', async () => {
    const source = Buffer.from('payload')
    const target = command({ failWrite: true })
    await expect(writeWorkspaceTransferFileToStdin(file('src/data.bin', source), target.fake, limits)).rejects.toThrow(/stdin write failed/)
    expect(target.calls).toEqual(['write', 'kill', 'close', 'wait'])
  })
})


describe('workspace stdin upload cancellation and empty files', () => {
  const limits: WorkspaceTransferLimits = {
    maxFiles: 2,
    maxEntries: 4,
    maxFileBytes: 32,
    maxTotalBytes: 64,
    chunkBytes: 8,
  }

  it('accepts an empty file with the SHA-256 of the empty byte sequence', async () => {
    const empty = Buffer.alloc(0)
    const calls: string[] = []
    const command: WorkspaceStdinCommand = {
      async writeStdin() { calls.push('write') },
      async closeStdin() { calls.push('close') },
      async wait() { calls.push('wait'); return { exitCode: 0 } },
      async kill() { calls.push('kill') },
    }
    await writeWorkspaceTransferFileToStdin({
      path: 'empty.bin',
      sizeBytes: 0,
      sha256: createHash('sha256').update(empty).digest('hex'),
      chunks: (async function* () {})(),
    }, command, limits)
    expect(calls).toEqual(['close', 'wait'])
  })

  it('aborts before forwarding the next chunk and terminates the writer', async () => {
    const source = Buffer.from('payload')
    const controller = new AbortController()
    controller.abort(new Error('cancel transfer'))
    const calls: string[] = []
    const command: WorkspaceStdinCommand = {
      async writeStdin() { calls.push('write') },
      async closeStdin() { calls.push('close') },
      async wait() { calls.push('wait'); return { exitCode: null } },
      async kill() { calls.push('kill') },
    }
    const upload: WorkspaceTransferFile = {
      path: 'cancel.bin',
      sizeBytes: source.byteLength,
      sha256: createHash('sha256').update(source).digest('hex'),
      chunks: (async function* () { yield { offset: 0, bytes: source } })(),
    }
    await expect(writeWorkspaceTransferFileToStdin(upload, command, limits, controller.signal))
      .rejects.toThrow(/cancel transfer/)
    expect(calls).toEqual(['kill', 'close', 'wait'])
  })
})
