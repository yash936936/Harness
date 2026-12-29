import { chmod, link, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FileProviderSetupAudit } from '../src/server/provider-setup-audit.js'

const directories: string[] = []

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'harness-provider-audit-'))
  directories.push(root)
  return { root, path: join(root, '.harness', 'provider-setup-events.jsonl') }
}

afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe('FileProviderSetupAudit', () => {
  it('writes append-only JSONL outcomes without accepting secret fields', async () => {
    const { path } = await fixture()
    const audit = new FileProviderSetupAudit(path)
    await audit.append({ action: 'test', phase: 'started', provider: 'openai', host: 'api.openai.com' })
    await audit.append({ action: 'test', phase: 'succeeded', provider: 'openai', host: 'api.openai.com' })
    await audit.append({ action: 'binding-consent-grant', phase: 'succeeded', provider: 'openai', host: 'api.openai.com' })
    await audit.append({ action: 'host-consent-grant', phase: 'succeeded', provider: 'openrouter', host: 'openrouter.ai' })
    await audit.append({ action: 'host-consent-revoke', phase: 'succeeded', provider: 'openrouter', host: 'openrouter.ai' })
    const lines = (await readFile(path, 'utf8')).trimEnd().split(String.fromCharCode(10))
    expect(lines).toHaveLength(5)
    expect(lines.map((line) => JSON.parse(line))).toEqual(expect.arrayContaining([
      expect.objectContaining({ version: 1, action: 'test', phase: 'started', provider: 'openai', host: 'api.openai.com' }),
      expect.objectContaining({ version: 1, action: 'test', phase: 'succeeded', provider: 'openai', host: 'api.openai.com' }),
    ]))
    expect(lines.join('')).not.toContain('apiKey')
    await expect(audit.append({ action: 'test', phase: 'succeeded', apiKey: 'secret' } as never)).rejects.toThrow(/invalid event/)
  })

  it('serializes concurrent appends into complete independent records', async () => {
    const { path } = await fixture()
    const audit = new FileProviderSetupAudit(path)
    await Promise.all(Array.from({ length: 8 }, (_, index) => audit.append({
      action: 'save',
      phase: 'succeeded',
      provider: index % 2 === 0 ? 'openai' : 'openrouter',
      host: index % 2 === 0 ? 'api.openai.com' : 'openrouter.ai',
    })))
    const lines = (await readFile(path, 'utf8')).trimEnd().split(String.fromCharCode(10))
    expect(lines).toHaveLength(8)
    expect(lines.map((line) => JSON.parse(line).action)).toEqual(Array(8).fill('save'))
  })

  it('refuses to append after an interrupted partial record', async () => {
    const { path } = await fixture()
    const audit = new FileProviderSetupAudit(path)
    await import('node:fs/promises').then(({ mkdir }) => mkdir(dirname(path), { recursive: true }))
    await writeFile(path, '{"version":1', { mode: 0o600 })
    await expect(audit.append({ action: 'delete', phase: 'started' })).rejects.toThrow(/incomplete final record/)
    expect(await readFile(path, 'utf8')).toBe('{"version":1')
  })

  it.skipIf(process.platform === 'win32')('rejects hard-linked and group/world-readable audit files', async () => {
    const { root, path } = await fixture()
    const audit = new FileProviderSetupAudit(path)
    const parent = join(root, '.harness')
    await import('node:fs/promises').then(({ mkdir }) => mkdir(parent, { recursive: true }))
    const shared = join(root, 'shared.jsonl')
    await writeFile(shared, '', { mode: 0o600 })
    await link(shared, path)
    await expect(audit.append({ action: 'delete', phase: 'started' })).rejects.toThrow(/one link/)
    await rm(path)
    await rm(shared)

    await writeFile(path, '', { mode: 0o644 })
    await chmod(path, 0o644)
    await expect(audit.append({ action: 'delete', phase: 'started' })).rejects.toThrow(/private regular non-symlink file/)
  })

  it('refuses symlink targets and enforces the append-only size ceiling', async () => {
    const { root, path } = await fixture()
    const audit = new FileProviderSetupAudit(path)
    const parent = join(root, '.harness')
    await import('node:fs/promises').then(({ mkdir }) => mkdir(parent, { recursive: true }))
    const target = join(root, 'outside.jsonl')
    await writeFile(target, '')
    if (process.platform !== 'win32') {
      await symlink(target, path)
      await expect(audit.append({ action: 'delete', phase: 'started' })).rejects.toThrow()
      await rm(path)
    }
    await writeFile(path, Buffer.alloc(8 * 1024 * 1024), { mode: 0o600 })
    await expect(audit.append({ action: 'delete', phase: 'started' })).rejects.toThrow(/8 MiB limit/)
  })
})
