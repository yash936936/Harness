import { createHash } from 'node:crypto'
import { lstat, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'

const MAX_FILE_BYTES = 2 * 1024 * 1024

interface Entry { path: string; before: string | null; after?: string | null }
export interface RevertResult { restored: string[]; skipped: string[] }

/** Records what each file held before a task changed it, so the change can be undone. */
export class TaskUndo {
  constructor(private readonly root: string) {}

  private journal(taskId: string): string { return join(this.root, '.harness', 'undo', `${taskId}.json`) }

  /** Resolve a tool path, refusing anything that leaves the project, including through a link. */
  private async locate(path: string): Promise<string | undefined> {
    const root = await realpath(this.root)
    const target = resolve(root, path)
    if (!target.startsWith(root + sep)) return undefined
    let existing = target
    while (!(await lstat(existing).catch(() => undefined))) existing = dirname(existing)
    return (await realpath(existing)) === existing ? target : undefined
  }

  private async content(target: string): Promise<Buffer | null | undefined> {
    const info = await lstat(target).catch(() => undefined)
    if (!info) return null
    if (!info.isFile() || info.size > MAX_FILE_BYTES) return undefined
    return readFile(target)
  }

  private async load(taskId: string): Promise<Entry[]> {
    try { return JSON.parse(await readFile(this.journal(taskId), 'utf8')) as Entry[] } catch { return [] }
  }

  private async save(taskId: string, entries: Entry[]): Promise<void> {
    await mkdir(dirname(this.journal(taskId)), { recursive: true, mode: 0o700 })
    await writeFile(this.journal(taskId), JSON.stringify(entries), { mode: 0o600 })
  }

  /** Call before a write. Only the first capture of a file is kept. */
  async capture(taskId: string, path: string): Promise<void> {
    const target = await this.locate(path)
    if (!target) return
    const entries = await this.load(taskId)
    if (entries.some((entry) => entry.path === target)) return
    const before = await this.content(target)
    if (before === undefined) return
    await this.save(taskId, [...entries, { path: target, before: before?.toString('base64') ?? null }])
  }

  /** Call when the task ends: remember what it left behind. */
  async seal(taskId: string): Promise<void> {
    const entries = await this.load(taskId)
    if (!entries.length) return
    for (const entry of entries) {
      const now = await this.content(entry.path)
      if (now !== undefined) entry.after = now === null ? null : digest(now)
    }
    await this.save(taskId, entries)
  }

  /** Restore only files still exactly as the task left them, so later edits are never overwritten. */
  async revert(taskId: string): Promise<RevertResult> {
    const result: RevertResult = { restored: [], skipped: [] }
    const remaining: Entry[] = []
    const root = await realpath(this.root)
    for (const entry of await this.load(taskId)) {
      const name = entry.path.slice(root.length + 1)
      const target = await this.locate(name)
      const now = target ? await this.content(target) : undefined
      const current = now === undefined ? undefined : now === null ? null : digest(now)
      const original = entry.before === null ? null : digest(Buffer.from(entry.before, 'base64'))
      if (current === original) continue
      if (!target || entry.after === undefined || current !== entry.after) {
        result.skipped.push(name)
        remaining.push(entry)
        continue
      }
      if (entry.before === null) await rm(target)
      else await writeFile(target, Buffer.from(entry.before, 'base64'))
      result.restored.push(name)
    }
    if (result.restored.length || remaining.length) await this.save(taskId, remaining)
    return result
  }
}

function digest(value: Buffer): string { return createHash('sha256').update(value).digest('hex') }
