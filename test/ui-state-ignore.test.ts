import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ignoreStateDirectory } from '../src/server/start-ui.js'

describe('UI state directory', () => {
  it('ignores everything in Git and never overwrites an owner file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'harness-ignore-'))
    try {
      await ignoreStateDirectory(dir)
      expect(await readFile(join(dir, '.gitignore'), 'utf8')).toBe('*\n')
      await writeFile(join(dir, '.gitignore'), 'mine\n')
      await ignoreStateDirectory(dir)
      expect(await readFile(join(dir, '.gitignore'), 'utf8')).toBe('mine\n')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
