import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  appendTextFileNoFollow,
  readTextFileNoFollow,
  readTextLinesNoFollow,
  readTextFileSyncNoFollow,
  truncateFileNoFollow,
} from '../src/util/secure-file.js'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })
const temp = () => { const dir = mkdtempSync(join(tmpdir(), 'secure-file-')); dirs.push(dir); return dir }

describe('persistent state no-follow helpers', () => {
  it('reads regular files and rejects a symlink as the final component', async () => {
    const dir = temp()
    const real = join(dir, 'real.json')
    const link = join(dir, 'link.json')
    writeFileSync(real, '{"safe":true}')
    expect(await readTextFileNoFollow(real)).toBe('{"safe":true}')
    expect(readTextFileSyncNoFollow(real)).toBe('{"safe":true}')
    try { symlinkSync(real, link, 'file') } catch { return }
    await expect(readTextFileNoFollow(link)).rejects.toThrow(/regular non-symlink/)
    expect(() => readTextFileSyncNoFollow(link)).toThrow(/regular non-symlink/)
  })

  it('rejects symlinked parent directories before reading or appending', async () => {
    const dir = temp()
    const realDir = join(dir, 'real')
    const linkedDir = join(dir, 'linked')
    mkdirSync(realDir)
    writeFileSync(join(realDir, 'state.json'), '{"safe":true}')
    try { symlinkSync(realDir, linkedDir, 'dir') } catch { return }
    await expect(readTextFileNoFollow(join(linkedDir, 'state.json'))).rejects.toThrow(/parent is not a real directory/)
    await expect(appendTextFileNoFollow(join(linkedDir, 'state.json'), 'unsafe')).rejects.toThrow(/parent is not a real directory/)
  })

  it('bounds individual streamed lines while preserving UTF-8 and newline boundaries', async () => {
    const dir = temp()
    const file = join(dir, 'records.jsonl')
    writeFileSync(file, 'αβ\nshort\n終')
    const records: Array<{ line: string; newline: boolean }> = []
    for await (const record of readTextLinesNoFollow(file, { maxLineBytes: 5 })) records.push(record)
    expect(records).toEqual([
      { line: 'αβ', newline: true },
      { line: 'short', newline: true },
      { line: '終', newline: false },
    ])
  })

  it('bounds streamed range reads by bytes and preserves whole-record offsets', async () => {
    const dir = temp()
    const file = join(dir, 'bounded.jsonl')
    writeFileSync(file, 'one\\ntwo\\nthree\\n')
    const firstPage: string[] = []
    for await (const record of readTextLinesNoFollow(file, { maxBytes: 8 })) firstPage.push(record.line)
    expect(firstPage).toEqual(['one', 'two'])
    const secondPage: string[] = []
    for await (const record of readTextLinesNoFollow(file, { startOffset: 8, maxBytes: 6 })) secondPage.push(record.line)
    expect(secondPage).toEqual(['three'])
    await expect(async () => {
      for await (const _record of readTextLinesNoFollow(file, { startOffset: 5, maxBytes: 6 })) { /* consume */ }
    }).rejects.toThrow(/record boundary/)
  })

  it('rejects an oversized record before buffering the rest of the file', async () => {
    const dir = temp()
    const file = join(dir, 'oversized.jsonl')
    writeFileSync(file, 'x'.repeat(1024 * 1024 + 100) + '\nnext')
    const iterator = readTextLinesNoFollow(file, { maxLineBytes: 1024 })
    await expect(iterator.next()).rejects.toThrow(/exceeds the 1024-byte line limit/)
  })

  it('appends and truncates only a regular non-symlink file', async () => {
    const dir = temp()
    const file = join(dir, 'events.jsonl')
    writeFileSync(file, '{"seq":1}\n')
    await appendTextFileNoFollow(file, '{"seq":2}\n')
    expect(await readTextFileNoFollow(file)).toBe('{"seq":1}\n{"seq":2}\n')
    await truncateFileNoFollow(file, 9)
    expect(await readTextFileNoFollow(file)).toBe('{"seq":1}')
  })
})
