import { Context } from 'cordis'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { linkMock } = vi.hoisted(() => ({ linkMock: vi.fn() }))

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return { ...actual, link: linkMock }
})

import { SessionLog } from '../src/bundles/session-log/index.js'
import { ToolRegistry } from '../src/bundles/tool-registry/index.js'
import { EgressPolicy } from '../src/bundles/egress/index.js'
import { Sandbox } from '../src/bundles/sandbox/index.js'
import { LocalTools } from '../src/bundles/tools-local/index.js'

const dirs: string[] = []
function temp(): string {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'tools-local-fallback-')))
  dirs.push(path)
  return path
}

afterEach(() => {
  linkMock.mockReset()
  for (const path of dirs.splice(0)) rmSync(path, { recursive: true, force: true })
})

describe('tools-local exclusive-create fallback directory race', () => {
  it('refuses the fallback if the target directory becomes an outside symlink after link fails', async () => {
    const root = temp()
    const outside = temp()
    const targetDirectory = join(root, 'nested')
    mkdirSync(targetDirectory)

    const ctx = new Context()
    await ctx.plugin(SessionLog, { memory: true })
    await ctx.plugin(ToolRegistry)
    await ctx.plugin(EgressPolicy, { projectId: 'tools-local-fallback-race' })
    await ctx.plugin(Sandbox)
    await ctx.plugin(LocalTools, { root })

    linkMock.mockImplementation(async () => {
      renameSync(targetDirectory, join(root, 'nested-original'))
      symlinkSync(outside, targetDirectory, 'dir')
      throw Object.assign(new Error('hard links are unavailable'), { code: 'ENOTSUP' })
    })

    const result = await ctx.tools.call(
      'write_file',
      { path: 'nested/new.txt', content: 'must-not-escape' },
      { sessionId: 'fallback-race' },
    )

    expect(linkMock).toHaveBeenCalledTimes(1)
    expect(result.ok).toBe(false)
    expect(existsSync(join(outside, 'new.txt'))).toBe(false)
  })
})
