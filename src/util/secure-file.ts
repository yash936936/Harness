import { constants, lstatSync, openSync, fstatSync, readFileSync, closeSync } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'
import { lstat, open } from 'node:fs/promises'
import { dirname, parse, resolve, sep, join } from 'node:path'

function parentParts(path: string): string[] {
  const absolute = resolve(path)
  const root = parse(absolute).root
  const parent = dirname(absolute)
  const relative = parent.slice(root.length)
  const parts = relative.split(sep).filter(Boolean)
  const out: string[] = []
  let current = root
  for (const part of parts) {
    current = join(current, part)
    out.push(current)
  }
  return out
}

/** Refuse symlinked or non-directory ancestors of a persistent state file. */
export async function assertNoSymlinkParents(path: string): Promise<void> {
  for (const parent of parentParts(path)) {
    try {
      const st = await lstat(parent)
      if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`state path parent is not a real directory: ${parent}`)
    } catch (error: any) {
      if (error?.code === 'ENOENT') return
      throw error
    }
  }
}

/** Synchronous counterpart for constructors that load persisted limits before startup. */
export function assertNoSymlinkParentsSync(path: string): void {
  for (const parent of parentParts(path)) {
    try {
      const st = lstatSync(parent)
      if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`state path parent is not a real directory: ${parent}`)
    } catch (error: any) {
      if (error?.code === 'ENOENT') return
      throw error
    }
  }
}

async function openExisting(path: string) {
  await assertNoSymlinkParents(path)
  const before = await lstat(path)
  if (!before.isFile() || before.isSymbolicLink()) throw new Error(`state file is not a regular non-symlink file: ${path}`)
  const noFollow = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0
  const handle = await open(path, constants.O_RDONLY | noFollow)
  try {
    const opened = await handle.stat()
    const after = await lstat(path)
    if (!after.isFile() || after.isSymbolicLink() ||
        (process.platform !== 'win32' && opened.ino !== 0 && (opened.ino !== after.ino || opened.dev !== after.dev))) {
      throw new Error(`state file changed while opening: ${path}`)
    }
    await assertNoSymlinkParents(path)
    return handle
  } catch (error) {
    await handle.close().catch(() => {})
    throw error
  }
}

export async function readTextFileNoFollow(path: string): Promise<string> {
  const handle = await openExisting(path)
  try { return await handle.readFile({ encoding: 'utf8' }) }
  finally { await handle.close() }
}

/** Default maximum UTF-8 byte length of one persisted JSONL/text record. */
export const DEFAULT_MAX_TEXT_LINE_BYTES = 1024 * 1024

/** Stream UTF-8 lines from a verified regular file without following a symlink. */
export async function* readTextLinesNoFollow(
  path: string,
  options: { maxLineBytes?: number; maxBytes?: number; startOffset?: number } = {},
): AsyncGenerator<{ line: string; newline: boolean }> {
  const maxLineBytes = options.maxLineBytes ?? DEFAULT_MAX_TEXT_LINE_BYTES
  if (!Number.isSafeInteger(maxLineBytes) || maxLineBytes < 1) {
    throw new RangeError('maxLineBytes must be a positive safe integer')
  }
  const maxBytes = options.maxBytes ?? Number.MAX_SAFE_INTEGER
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new RangeError('maxBytes must be a positive safe integer')
  const startOffset = options.startOffset ?? 0
  if (!Number.isSafeInteger(startOffset) || startOffset < 0) throw new RangeError('startOffset must be a non-negative safe integer')
  const handle = await openExisting(path)
  try {
    const fileSize = (await handle.stat()).size
    if (startOffset > fileSize) throw new RangeError('startOffset exceeds the file size')
    if (startOffset > 0) {
      const previous = Buffer.alloc(1)
      const { bytesRead } = await handle.read(previous, 0, 1, startOffset - 1)
      if (bytesRead !== 1 || previous[0] !== 0x0a) throw new RangeError('startOffset must point to a JSONL record boundary')
    }
  } catch (error) {
    await handle.close()
    throw error
  }
  const decoder = new StringDecoder('utf8')
  const buffer = Buffer.alloc(64 * 1024)
  let pending = ''
  let position = startOffset
  let yieldedBytes = 0
  try {
    for (;;) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position)
      if (bytesRead === 0) break
      position += bytesRead
      const decoded = decoder.write(buffer.subarray(0, bytesRead))
      let start = 0
      for (;;) {
        const newlineAt = decoded.indexOf('\n', start)
        if (newlineAt < 0) break
        const line = pending + decoded.slice(start, newlineAt)
        if (Buffer.byteLength(line, 'utf8') > maxLineBytes) {
          throw new RangeError(`text record in ${path} exceeds the ${maxLineBytes}-byte line limit`)
        }
        const lineBytes = Buffer.byteLength(line, 'utf8') + 1
        if (yieldedBytes + lineBytes > maxBytes) return
        yieldedBytes += lineBytes
        yield { line, newline: true }
        pending = ''
        start = newlineAt + 1
      }
      pending += decoded.slice(start)
      if (Buffer.byteLength(pending, 'utf8') > maxLineBytes) {
        throw new RangeError(`text record in ${path} exceeds the ${maxLineBytes}-byte line limit`)
      }
    }
    pending += decoder.end()
    if (Buffer.byteLength(pending, 'utf8') > maxLineBytes) {
      throw new RangeError(`text record in ${path} exceeds the ${maxLineBytes}-byte line limit`)
    }
    if (pending.length > 0) {
      const lineBytes = Buffer.byteLength(pending, 'utf8')
      if (yieldedBytes + lineBytes <= maxBytes) yield { line: pending, newline: false }
    }
  } finally {
    await handle.close()
  }
}

/** Read a byte range from a verified regular file without following a symlink. */
export async function readTextRangeNoFollow(path: string, offset: number, length: number): Promise<string> {
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0) {
    throw new RangeError('state file range must use non-negative safe integers')
  }
  const handle = await openExisting(path)
  try {
    const buffer = Buffer.alloc(length)
    let total = 0
    while (total < length) {
      const { bytesRead } = await handle.read(buffer, total, length - total, offset + total)
      if (bytesRead === 0) break
      total += bytesRead
    }
    if (total !== length) throw new Error(`state file changed while reading range: ${path}`)
    return buffer.toString('utf8')
  } finally { await handle.close() }
}

export async function readBufferFileNoFollow(path: string): Promise<Buffer> {
  const handle = await openExisting(path)
  try { return await handle.readFile() }
  finally { await handle.close() }
}

function openExistingSync(path: string): number {
  assertNoSymlinkParentsSync(path)
  const before = lstatSync(path)
  if (!before.isFile() || before.isSymbolicLink()) throw new Error(`state file is not a regular non-symlink file: ${path}`)
  const noFollow = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0
  const fd = openSync(path, constants.O_RDONLY | noFollow)
  try {
    const opened = fstatSync(fd)
    const after = lstatSync(path)
    if (!after.isFile() || after.isSymbolicLink() ||
        (process.platform !== 'win32' && opened.ino !== 0 && (opened.ino !== after.ino || opened.dev !== after.dev))) {
      throw new Error(`state file changed while opening: ${path}`)
    }
    assertNoSymlinkParentsSync(path)
    return fd
  } catch (error) {
    closeSync(fd)
    throw error
  }
}

export function readTextFileSyncNoFollow(path: string): string {
  const fd = openExistingSync(path)
  try { return readFileSync(fd, 'utf8') }
  finally { closeSync(fd) }
}

export function readBufferFileSyncNoFollow(path: string): Buffer {
  const fd = openExistingSync(path)
  try { return readFileSync(fd) }
  finally { closeSync(fd) }
}

/** Append to a regular state file without following a final-component symlink. */
export async function appendTextFileNoFollow(path: string, text: string): Promise<void> {
  await assertNoSymlinkParents(path)
  const noFollow = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0
  const handle = await open(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | noFollow, 0o600)
  try {
    const opened = await handle.stat()
    const current = await lstat(path)
    if (!current.isFile() || current.isSymbolicLink() ||
        (process.platform !== 'win32' && opened.ino !== 0 && (opened.ino !== current.ino || opened.dev !== current.dev))) {
      throw new Error(`state file changed while opening for append: ${path}`)
    }
    await assertNoSymlinkParents(path)
    await handle.writeFile(text, 'utf8')
    await handle.sync()
  } finally { await handle.close() }
}

/** Truncate a regular state file without following a final-component symlink. */
export async function truncateFileNoFollow(path: string, length: number): Promise<void> {
  await assertNoSymlinkParents(path)
  const noFollow = typeof constants.O_NOFOLLOW === 'number' ? constants.O_NOFOLLOW : 0
  const handle = await open(path, constants.O_WRONLY | noFollow)
  try {
    const opened = await handle.stat()
    const current = await lstat(path)
    if (!current.isFile() || current.isSymbolicLink() ||
        (process.platform !== 'win32' && opened.ino !== 0 && (opened.ino !== current.ino || opened.dev !== current.dev))) {
      throw new Error(`state file changed while opening for truncate: ${path}`)
    }
    await assertNoSymlinkParents(path)
    await handle.truncate(length)
    await handle.sync()
  } finally { await handle.close() }
}

/** Change permissions through the verified open handle, never by re-resolving a path after validation. */
export async function chmodFileNoFollow(path: string, mode: number): Promise<void> {
  const handle = await openExisting(path)
  try { await handle.chmod(mode) }
  finally { await handle.close() }
}
