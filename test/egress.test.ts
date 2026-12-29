import { Context } from 'cordis'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EgressError, EgressPolicy, FileConsentStore, MemoryConsentStore, type EgressConfig } from '../src/bundles/egress/index.js'

describe('egress: consent stores', () => {
  it('MemoryConsentStore: no record until set, does not survive a new instance', async () => {
    const store = new MemoryConsentStore()
    expect(await store.get('p1')).toBeUndefined()
    await store.set({ projectId: 'p1', consented: true, decidedAt: 'now' })
    expect(await store.get('p1')).toMatchObject({ consented: true })
    expect(await new MemoryConsentStore().get('p1')).toBeUndefined()
  })

  it('MemoryConsentStore does not expose its stored record by reference', async () => {
    const store = new MemoryConsentStore()
    const input = { projectId: 'p', consented: false, decidedAt: 'x' }
    await store.set(input)
    input.consented = true
    const returned = await store.get('p')!
    returned!.consented = true
    expect(await store.get('p')).toMatchObject({ consented: false })
  })

  describe('FileConsentStore', () => {
    let dir: string
    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'egress-test-'))
    })
    afterEach(async () => {
      await rm(dir, { recursive: true, force: true })
    })

    it('persists a consent record to a fresh file, creating parent directories', async () => {
      const path = join(dir, 'nested', 'consent.json')
      const store = new FileConsentStore(path)
      expect(await store.get('proj')).toBeUndefined()
      await store.set({ projectId: 'proj', consented: true, decidedAt: '2026-01-01T00:00:00.000Z' })
      const onDisk = JSON.parse(await readFile(path, 'utf8'))
      expect(onDisk).toMatchObject({ proj: { consented: true } })
    })

    it('a fresh FileConsentStore pointed at the same path reads what an earlier one wrote (the actual "survives restart" property)', async () => {
      const path = join(dir, 'consent.json')
      await new FileConsentStore(path).set({ projectId: 'proj', consented: true, decidedAt: 'x' })
      const reopened = new FileConsentStore(path)
      expect(await reopened.get('proj')).toMatchObject({ projectId: 'proj', consented: true })
    })

    it('returns a defensive copy of a persisted consent record', async () => {
      const path = join(dir, 'consent.json')
      const store = new FileConsentStore(path)
      await store.set({ projectId: 'proj', consented: false, decidedAt: 'x' })
      const returned = await store.get('proj')
      returned!.consented = true
      expect(await store.get('proj')).toMatchObject({ consented: false })
    })

    it('keeps other projects intact when one project is updated', async () => {
      const path = join(dir, 'consent.json')
      const store = new FileConsentStore(path)
      await store.set({ projectId: 'a', consented: true, decidedAt: 'x' })
      await store.set({ projectId: 'b', consented: false, decidedAt: 'y' })
      expect(await store.get('a')).toMatchObject({ consented: true })
      expect(await store.get('b')).toMatchObject({ consented: false })
    })

    it('does not lose distinct project updates from concurrent store instances', async () => {
      const path = join(dir, 'consent.json')
      const a = new FileConsentStore(path)
      const b = new FileConsentStore(path)
      await Promise.all([
        a.set({ projectId: 'project-a', consented: true, decidedAt: 'a' }),
        b.set({ projectId: 'project-b', consented: false, decidedAt: 'b' }),
      ])
      const reopened = new FileConsentStore(path)
      expect(await reopened.get('project-a')).toMatchObject({ consented: true })
      expect(await reopened.get('project-b')).toMatchObject({ consented: false })
    })

    it.skipIf(process.platform === 'win32')('rejects a symlinked consent store instead of trusting its target', async () => {
      const target = join(dir, 'attacker-controlled.json')
      const link = join(dir, 'consent-link.json')
      await writeFile(target, JSON.stringify({ project: { projectId: 'project', consented: true, decidedAt: 'now' } }))
      await symlink(target, link)
      const store = new FileConsentStore(link)
      await expect(store.get('project')).rejects.toThrow(/regular non-symlink file/)
    })

    it('treats special object keys as ordinary project ids without prototype inheritance', async () => {
      const path = join(dir, 'consent.json')
      const store = new FileConsentStore(path)
      await store.set({ projectId: '__proto__', consented: true, decidedAt: 'x' })
      await store.set({ projectId: 'constructor', consented: false, decidedAt: 'y' })
      expect(await store.get('__proto__')).toMatchObject({ projectId: '__proto__', consented: true })
      expect(await store.get('constructor')).toMatchObject({ projectId: 'constructor', consented: false })
      expect(await store.get('toString')).toBeUndefined()
    })
  })
})

async function bootPolicy(config: Partial<EgressConfig> = {}) {
  const ctx = new Context()
  await ctx.plugin(EgressPolicy, { projectId: 'test', ...config })
  return ctx
}

describe('egress: EgressPolicy', () => {
  it('adds an exact public DNS host only after explicit confirmation and can revoke it', async () => {
    const ctx = await bootPolicy()
    expect(() => ctx.egress.addAllowedHost('api.example.com', false)).toThrow(/explicit confirmation/)
    ctx.egress.addAllowedHost('api.example.com', true)
    expect(ctx.egress.isAllowedHost('api.example.com')).toBe(true)
    expect(ctx.egress.removeAllowedHost('api.example.com')).toBe(true)
    expect(ctx.egress.isAllowedHost('api.example.com')).toBe(false)
  })

  it.each(['localhost', 'api.localhost', 'service.local', 'metadata.internal', '127.0.0.1', '10.0.0.1', '*.example.com', 'https://api.example.com'])(
    'rejects unsafe or non-host values: %s',
    async (host) => {
      const ctx = await bootPolicy()
      expect(() => ctx.egress.addAllowedHost(host, true)).toThrow()
    },
  )
  it('requires projectId', async () => {
    const ctx = new Context()
    await expect(ctx.plugin(EgressPolicy, {} as any)).rejects.toThrow(EgressError)
  })

  it('hasConsent is false with no record, true after grantConsent, false again after revokeConsent', async () => {
    const ctx = await bootPolicy()
    expect(await ctx.egress.hasConsent()).toBe(false)
    await ctx.egress.grantConsent()
    expect(await ctx.egress.hasConsent()).toBe(true)
    await ctx.egress.revokeConsent()
    expect(await ctx.egress.hasConsent()).toBe(false)
  })

  it('consent is tracked per project, not globally: a different projectId has its own record', async () => {
    const { MemoryConsentStore: Store } = await import('../src/bundles/egress/index.js')
    const shared = new Store()
    const ctxA = new Context()
    await ctxA.plugin(EgressPolicy, { projectId: 'a', consentStore: shared })
    await ctxA.egress.grantConsent()
    const ctxB = new Context()
    await ctxB.plugin(EgressPolicy, { projectId: 'b', consentStore: shared })
    expect(await ctxB.egress.hasConsent()).toBe(false)
  })

  it('allowlist: empty by default (nothing allowed), exact-match only', async () => {
    const ctx = await bootPolicy({ allowedHosts: ['api.example.com'] })
    expect(ctx.egress.isAllowedHost('api.example.com')).toBe(true)
    expect(ctx.egress.isAllowedHost('evil.example.com')).toBe(false)
    expect(() => ctx.egress.assertAllowedHost('evil.example.com')).toThrow(EgressError)
    expect(() => ctx.egress.assertAllowedHost('api.example.com')).not.toThrow()
  })

  it('with no allowedHosts configured, every host is refused', async () => {
    const ctx = await bootPolicy()
    expect(ctx.egress.isAllowedHost('anything.com')).toBe(false)
  })

  describe('redaction', () => {
    it('redact() replaces every occurrence of a registered secret value with a named marker', async () => {
      const ctx = await bootPolicy({ secrets: { apiKey: 'sk-FAKESECRET123' } })
      expect(ctx.egress.redact('key=sk-FAKESECRET123 and again sk-FAKESECRET123')).toBe(
        'key=[redacted:apiKey] and again [redacted:apiKey]',
      )
    })

    it('redacts longer overlapping secrets before their prefixes', async () => {
      const ctx = await bootPolicy({ secrets: { short: 'token-123', long: 'token-1234' } })
      expect(ctx.egress.redact('first token-1234 second token-123')).toBe('first [redacted:long] second [redacted:short]')
    })

    it('registerSecret() adds a secret after boot; an empty/undefined value is a no-op', async () => {
      const ctx = await bootPolicy()
      ctx.egress.registerSecret('later', 'shh-do-not-leak')
      ctx.egress.registerSecret('empty', undefined)
      expect(ctx.egress.redact('token shh-do-not-leak here')).toBe('token [redacted:later] here')
      expect(ctx.egress.redact('nothing to see')).toBe('nothing to see')
    })

    it('redactValue() walks nested objects/arrays and redacts every string leaf, leaving structure and non-string values intact', async () => {
      const ctx = await bootPolicy({ secrets: { s: 'topsecret' } })
      const input = {
        messages: [{ role: 'user', content: 'here is topsecret data' }],
        nested: { list: ['a', 'topsecret', 3, null, true] },
        count: 5,
      }
      const out = ctx.egress.redactValue(input)
      expect(out).toEqual({
        messages: [{ role: 'user', content: 'here is [redacted:s] data' }],
        nested: { list: ['a', '[redacted:s]', 3, null, true] },
        count: 5,
      })
    })

    it('redacts secret values used as object keys as well as string leaves', async () => {
      const ctx = await bootPolicy({ secrets: { key: 'topsecret' } })
      expect(ctx.egress.redactValue({ topsecret: 'ordinary value' })).toEqual({
        '[redacted:key]': 'ordinary value',
      })
    })

    it('a seeded fake secret never survives redaction even split across a larger string', async () => {
      const ctx = await bootPolicy({ secrets: { k: 'AKIAFAKEEXAMPLE1234' } })
      const text = `export AWS_KEY=AKIAFAKEEXAMPLE1234\nsome other text AKIAFAKEEXAMPLE1234 end`
      const out = ctx.egress.redact(text)
      expect(out).not.toContain('AKIAFAKEEXAMPLE1234')
    })
  })
})
