import { constants as fsConstants } from 'node:fs'
import { lstat, mkdir, open, readdir } from 'node:fs/promises'
import { withFileLock } from '../../util/filelock.js'
import { assertNoSymlinkParents, DEFAULT_MAX_TEXT_LINE_BYTES, readTextLinesNoFollow } from '../../util/secure-file.js'
import { join } from 'node:path'
import type { SessionEvent, SessionStore } from './types.js'

interface SessionAppendMetadata { readonly byteOffset: number; readonly nextByteOffset: number }

const ID_RE = /^[A-Za-z0-9._-]+$/

type TailCursor =
  | { exists: false; seq: number }
  | { exists: true; seq: number; size: bigint; mtimeNs: bigint; ctimeNs: bigint; ino: bigint; dev: bigint }

/** Guards against path traversal via session ids. */
export function assertValidSessionId(id: string): void {
  if (!ID_RE.test(id) || id === '.' || id === '..') {
    throw new Error(`Invalid session id: ${JSON.stringify(id)}`)
  }
}

export class MemoryStore implements SessionStore {
  private sessions = new Map<string, SessionEvent[]>()

  async append(event: SessionEvent) {
    const list = this.sessions.get(event.sessionId) ?? []
    list.push(structuredClone(event))
    this.sessions.set(event.sessionId, list)
  }

  async read(sessionId: string) {
    return structuredClone(this.sessions.get(sessionId) ?? [])
  }
  async readRange(sessionId: string, fromSeq: number, toSeq: number) {
    return structuredClone((this.sessions.get(sessionId) ?? []).filter((event) => event.seq >= fromSeq && event.seq <= toSeq))
  }

  async peekLastSeq(sessionId: string) {
    const events = this.sessions.get(sessionId) ?? []
    return events.length ? events[events.length - 1]!.seq : 0
  }

  async list() {
    return [...this.sessions.keys()]
  }
}

/** One JSONL file per session: `<dir>/<sessionId>.jsonl`. */
export class JsonlStore implements SessionStore {
  private tailCursors = new Map<string, TailCursor>()
  private readonly maxTailCursors = 256

  constructor(private dir: string) {}

  private file(id: string) {
    assertValidSessionId(id)
    return join(this.dir, `${id}.jsonl`)
  }

  /**
   * Open a regular session file without following a symlink. Check its identity
   * after opening as a second guard on platforms without O_NOFOLLOW.
   */
  private async openRegular(id: string, flags: number, mode?: number) {
    const file = this.file(id)
    await assertNoSymlinkParents(file)
    try {
      const before = await lstat(file)
      if (!before.isFile() || before.isSymbolicLink()) {
        throw new Error(`session log ${id}: expected a regular non-symlink file`)
      }
    } catch (error: any) {
      if (error?.code !== 'ENOENT' || !(flags & fsConstants.O_CREAT)) throw error
    }

    const noFollow = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0
    const handle = await open(file, flags | noFollow, mode)
    try {
      const opened = await handle.stat()
      await assertNoSymlinkParents(file)
      const after = await lstat(file)
      if (!after.isFile() || after.isSymbolicLink() ||
          (process.platform !== 'win32' && opened.ino !== 0 && (after.ino !== opened.ino || after.dev !== opened.dev))) {
        throw new Error(`session log ${id}: file changed while opening; refusing`)
      }
      return handle
    } catch (error) {
      await handle.close().catch(() => {})
      throw error
    }
  }

  /** Exclude other PROCESSES appending to this session (BUG-07). Held only for one read-tail + one append. */
  async withLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const file = this.file(sessionId)
    await assertNoSymlinkParents(file)
    await mkdir(this.dir, { recursive: true })
    await assertNoSymlinkParents(file)
    return withFileLock(`${file}.lock`, fn)
  }

  /**
   * Find the last valid sequence. When the final record is torn, truncate only
   * that incomplete tail while the caller holds withLock(), before any later
   * append can bury it in the middle.
   */
  private async cursorMatches(sessionId: string, cursor: TailCursor): Promise<boolean> {
    try {
      await assertNoSymlinkParents(this.file(sessionId))
      const stat = await lstat(this.file(sessionId), { bigint: true })
      return cursor.exists && stat.isFile() && !stat.isSymbolicLink() &&
        stat.size === cursor.size && stat.mtimeNs === cursor.mtimeNs &&
        stat.ctimeNs === cursor.ctimeNs && stat.ino === cursor.ino && stat.dev === cursor.dev
    } catch (error: any) {
      return !cursor.exists && error?.code === 'ENOENT'
    }
  }

  private async rememberTail(sessionId: string, seq: number): Promise<void> {
    let cursor: TailCursor
    try {
      await assertNoSymlinkParents(this.file(sessionId))
      const stat = await lstat(this.file(sessionId), { bigint: true })
      if (!stat.isFile() || stat.isSymbolicLink()) {
        this.tailCursors.delete(sessionId)
        return
      }
      cursor = {
        exists: true, seq, size: stat.size, mtimeNs: stat.mtimeNs,
        ctimeNs: stat.ctimeNs, ino: stat.ino, dev: stat.dev,
      }
    } catch (error: any) {
      if (error?.code !== 'ENOENT') {
        this.tailCursors.delete(sessionId)
        return
      }
      cursor = { exists: false, seq }
    }
    this.tailCursors.delete(sessionId)
    this.tailCursors.set(sessionId, cursor)
    if (this.tailCursors.size > this.maxTailCursors) {
      const oldest = this.tailCursors.keys().next().value as string | undefined
      if (oldest !== undefined) this.tailCursors.delete(oldest)
    }
  }

  async peekLastSeq(sessionId: string): Promise<number> {
    let fh
    try {
      fh = await this.openRegular(sessionId, fsConstants.O_RDONLY)
    } catch (error: any) {
      if (error?.code === 'ENOENT') throw new Error(`session log ${sessionId}: source file is missing`)
      throw error
    }
    try {
      const size = (await fh.stat()).size
      if (size === 0) return 0
      const length = Math.min(size, DEFAULT_MAX_TEXT_LINE_BYTES + 1)
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await fh.read(buffer, 0, length, size - length)
      if (bytesRead !== length) throw new Error('session log changed while reading its bounded tail')
      const text = buffer.toString('utf8')
      const lines = text.split('\n')
      if (length < size) lines.shift()
      for (let index = lines.length - 1; index >= 0; index--) {
        const line = lines[index]!.trim()
        if (!line) continue
        try {
          const event = JSON.parse(line) as { seq?: unknown }
          if (typeof event.seq === 'number' && Number.isSafeInteger(event.seq) && event.seq >= 0) return event.seq
        } catch {
          if (index !== lines.length - 1) throw new Error('session log contains corruption in its bounded tail')
        }
      }
      throw new Error('session log has no valid event in its bounded tail window')
    } finally {
      await fh.close()
    }
  }

  async lastSeq(sessionId: string): Promise<number> {
    const cached = this.tailCursors.get(sessionId)
    if (cached && await this.cursorMatches(sessionId, cached)) {
      this.tailCursors.delete(sessionId)
      this.tailCursors.set(sessionId, cached)
      return cached.seq
    }
    this.tailCursors.delete(sessionId)
    await this.repairTornTail(sessionId)
    let fh
    try {
      fh = await this.openRegular(sessionId, fsConstants.O_RDONLY)
    } catch (e: any) {
      if (e?.code === 'ENOENT') {
        await this.rememberTail(sessionId, 0)
        return 0
      }
      throw e
    }
    let last = 0
    try {
      const size = (await fh.stat()).size
      let window = 64 * 1024
      for (;;) {
        const len = Math.min(window, size)
        const buf = Buffer.alloc(len)
        await fh.read(buf, 0, len, size - len)
        const lines = buf.toString('utf8').split('\n')
        const complete = len < size ? lines.slice(1) : lines
        let found = false
        for (let i = complete.length - 1; i >= 0; i--) {
          const line = complete[i]!.trim()
          if (!line) continue
          try {
            const seq = JSON.parse(line).seq
            if (typeof seq === 'number') {
              last = seq
              found = true
              break
            }
          } catch {
            /* malformed final record is repaired before this scan */
          }
        }
        if (found || len >= size) break
        window *= 4
      }
    } finally {
      await fh.close()
    }
    await this.rememberTail(sessionId, last)
    return last
  }

  /** Repair the final tail and reject corruption earlier in the append-only log. */
  private async repairTornTail(sessionId: string): Promise<void> {
    let fh
    try {
      fh = await this.openRegular(sessionId, fsConstants.O_RDWR)
    } catch (e: any) {
      if (e?.code === 'ENOENT') return
      throw e
    }
    try {
      const size = (await fh.stat()).size
      const text = await fh.readFile({ encoding: 'utf8' })
      const lines = text.split('\n')
      let last = lines.length - 1
      while (last >= 0 && !lines[last]!.trim()) last--
      for (let i = 0; i <= last; i++) {
        try {
          JSON.parse(lines[i]!)
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error
          if (i !== last) throw new Error(`Corrupt session log ${sessionId}: line ${i + 1} is not valid JSON`)
          const end = lines.slice(0, i).join('\n').length + (i > 0 ? 1 : 0)
          await fh.truncate(end)
          return
        }
      }
      if (last >= 0 && !text.endsWith('\n')) await fh.write(Buffer.from('\n'), 0, 1, size)
    } finally {
      await fh.close()
    }
  }

  async append(event: SessionEvent): Promise<SessionAppendMetadata> {
    const file = this.file(event.sessionId)
    const cached = this.tailCursors.get(event.sessionId)
    const cacheValid = cached ? await this.cursorMatches(event.sessionId, cached) : false
    await assertNoSymlinkParents(file)
    await mkdir(this.dir, { recursive: true })
    await assertNoSymlinkParents(file)
    const fh = await this.openRegular(event.sessionId, fsConstants.O_WRONLY | fsConstants.O_APPEND | fsConstants.O_CREAT, 0o600)
    let byteOffset = 0
    let nextByteOffset = 0
    try {
      byteOffset = (await fh.stat()).size
      await fh.appendFile(JSON.stringify(event) + '\n', 'utf8')
      nextByteOffset = (await fh.stat()).size
    } finally {
      await fh.close()
    }
    if (cacheValid) await this.rememberTail(event.sessionId, event.seq)
    else this.tailCursors.delete(event.sessionId)
    return { byteOffset, nextByteOffset }
  }

  async readRange(sessionId: string, fromSeq: number, toSeq: number, byteOffset?: number, maxBytes?: number): Promise<SessionEvent[]> {
    if (!Number.isSafeInteger(fromSeq) || !Number.isSafeInteger(toSeq) || fromSeq < 1 || toSeq < fromSeq) {
      throw new Error(`session log ${sessionId}: invalid sequence range ${fromSeq}..${toSeq}`)
    }
    const events: SessionEvent[] = []
    let pending: { line: string; lineNumber: number } | undefined
    let lineNumber = 0
    try {
      for await (const item of readTextLinesNoFollow(this.file(sessionId), { ...(byteOffset === undefined ? {} : { startOffset: byteOffset }), ...(maxBytes === undefined ? {} : { maxBytes }) })) {
        lineNumber++
        if (!item.line.trim()) continue
        if (pending) {
          let event: SessionEvent
          try { event = JSON.parse(pending.line) as SessionEvent }
          catch { throw new Error(`Corrupt session log ${sessionId}: line ${pending.lineNumber} is not valid JSON`) }
          if (event.seq >= fromSeq && event.seq <= toSeq) events.push(event)
          if (event.seq > toSeq) return events
        }
        pending = { line: item.line, lineNumber }
      }
    } catch (error: any) {
      if (error?.code === 'ENOENT') return []
      throw error
    }
    if (pending) {
      try {
        const event = JSON.parse(pending.line) as SessionEvent
        if (event.seq >= fromSeq && event.seq <= toSeq) events.push(event)
      } catch { /* tolerate only an incomplete final record */ }
    }
    return events
  }

  async read(sessionId: string): Promise<SessionEvent[]> {
    let fh
    try {
      fh = await this.openRegular(sessionId, fsConstants.O_RDONLY)
    } catch (e: any) {
      if (e?.code === 'ENOENT') return []
      throw e
    }
    let text: string
    try {
      text = await fh.readFile({ encoding: 'utf8' })
    } finally {
      await fh.close()
    }
    const lines = text.split('\n')
    const events: SessionEvent[] = []
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!
      if (!line.trim()) continue
      try {
        events.push(JSON.parse(line))
      } catch {
        const isLast = lines.slice(i + 1).every((l) => !l.trim())
        if (isLast) break
        throw new Error(`Corrupt session log ${sessionId}: line ${i + 1} is not valid JSON`)
      }
    }
    return events
  }

  async list() {
    await assertNoSymlinkParents(join(this.dir, '.session-log-path-check'))
    try {
      const names = await readdir(this.dir)
      return names.filter((n) => n.endsWith('.jsonl')).map((n) => n.slice(0, -6))
    } catch (e: any) {
      if (e?.code === 'ENOENT') return []
      throw e
    }
  }
}
