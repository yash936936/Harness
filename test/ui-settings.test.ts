import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadUiSettings, saveUpload } from '../src/server/ui-settings.js'

describe('UI settings and uploads', () => {
  it('ignores out-of-range saved values', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'h-set-'))
    await writeFile(join(dir, 's.json'), '{"maxSteps":9999,"requestsPerDay":100}')
    expect(await loadUiSettings(join(dir, 's.json'))).toMatchObject({ maxSteps: 10, requestsPerDay: 100, askBeforeWrites: 1 })
    await rm(dir, { recursive: true, force: true })
  })

  it('keeps uploads inside uploads/ and never overwrites', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'h-up-'))
    expect(await saveUpload(dir, '../../.env', Buffer.from('a'))).toBe('uploads/env')
    expect(await saveUpload(dir, 'env', Buffer.from('b'))).toBe('uploads/1-env')
    expect(await readFile(join(dir, 'uploads/env'), 'utf8')).toBe('a')
    await rm(dir, { recursive: true, force: true })
  })
})
