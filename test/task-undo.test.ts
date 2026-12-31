import { mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TaskUndo } from '../src/server/task-undo.js'

describe('task revert', () => {
  let root = ''
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'harness-undo-')) })
  afterEach(async () => { await rm(root, { recursive: true, force: true }) })

  it('restores edited files and removes created ones', async () => {
    await writeFile(join(root, 'a.txt'), 'before')
    const undo = new TaskUndo(root)
    await undo.capture('t', 'a.txt'); await undo.capture('t', 'new.txt')
    await writeFile(join(root, 'a.txt'), 'after'); await writeFile(join(root, 'new.txt'), 'x')
    await undo.seal('t')
    const result = await undo.revert('t')
    expect(result.restored.sort()).toEqual(['a.txt', 'new.txt'])
    expect(await readFile(join(root, 'a.txt'), 'utf8')).toBe('before')
    await expect(stat(join(root, 'new.txt'))).rejects.toThrow()
  })

  it('never overwrites a later edit', async () => {
    await writeFile(join(root, 'a.txt'), 'before')
    const undo = new TaskUndo(root)
    await undo.capture('t', 'a.txt')
    await writeFile(join(root, 'a.txt'), 'after'); await undo.seal('t')
    await writeFile(join(root, 'a.txt'), 'mine')
    expect(await undo.revert('t')).toEqual({ restored: [], skipped: ['a.txt'] })
    expect(await readFile(join(root, 'a.txt'), 'utf8')).toBe('mine')
  })

  it('ignores paths outside the project', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'harness-out-'))
    await writeFile(join(outside, 'f'), 'keep')
    await symlink(outside, join(root, 'link'), 'junction')
    const undo = new TaskUndo(root)
    await undo.capture('t', '../escape'); await undo.capture('t', 'link/f')
    expect(await undo.revert('t')).toEqual({ restored: [], skipped: [] })
    await rm(outside, { recursive: true, force: true })
  })
})
