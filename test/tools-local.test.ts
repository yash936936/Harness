/** Real filesystem tools plus a test-only sandbox provider backed by the subprocess bundle. */
import { Context } from 'cordis'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { SessionLog } from '../src/bundles/session-log/index.js'
import { ToolRegistry } from '../src/bundles/tool-registry/index.js'
import { Subprocess } from '../src/bundles/subprocess/index.js'
import { EgressPolicy } from '../src/bundles/egress/index.js'
import { Sandbox } from '../src/bundles/sandbox/index.js'
import { PolicyGates, type ApprovalDecision, type PolicyConfig } from '../src/bundles/policy-gates/index.js'
import { COMMAND_TOOL, LocalTools, commandRisk, type LocalToolsConfig } from '../src/bundles/tools-local/index.js'
import type { ToolCallEvent } from '../src/bundles/tool-registry/index.js'
import { isHarnessInternal, isSecretPath } from '../src/bundles/tools-local/paths.js'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
function tmp(): string {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'harness-tl-')))
  dirs.push(d)
  return d
}
const canSymlink = (() => {
  try {
    const d = tmp()
    symlinkSync(d, join(d, 'l'))
    return true
  } catch {
    return false
  }
})()
const hasGit = (() => {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

async function boot(config: LocalToolsConfig = {}, policy?: PolicyConfig | false, providerEnvAllowlist: string[] = ['PATH']) {
  const root = config.root ?? tmp()
  const ctx = new Context()
  await ctx.plugin(SessionLog, { memory: true })
  await ctx.plugin(ToolRegistry)
  await ctx.plugin(Subprocess)
  await ctx.plugin(EgressPolicy, { projectId: 'tools-local-test' })
  await ctx.plugin(Sandbox)
  // Explicit test double only. Production run_command never invokes ctx.subprocess directly.
  ctx.sandbox.register({ name: 'test-double', destination: 'local', doctor: async () => ({ ok: true, detail: 'test double' }), run: async (req) => { const r = await ctx.subprocess.run(req.command[0]!, req.command.slice(1), { timeoutMs: req.timeoutMs, cwd: root, envAllowlist: providerEnvAllowlist, maxOutputBytes: 100_000, signal: req.signal }); return { provider: 'test-double', leaseId: 'test-lease', exitCode: r.exitCode, ...(r.spawnError ? { spawnError: r.spawnError } : {}), stdout: r.stdout, stderr: r.stderr, timedOut: r.timedOut, aborted: r.aborted, durationMs: r.durationMs, released: true } } }, { default: true })
  await ctx.plugin(LocalTools, { ...config, root })
  if (policy !== false && policy !== undefined) await ctx.plugin(PolicyGates, { projectRoot: root, approvalTimeoutMs: 400, ...policy })
  const call = (name: string, input: unknown) => ctx.tools.call(name, input, { sessionId: 's' })
  const events = async (type: string) => (await ctx.log.read('s')).filter((e) => e.type === type)
  return { ctx, root, call, events }
}
const put = (root: string, rel: string, text: string) => {
  const p = join(root, rel)
  mkdirSync(join(p, '..'), { recursive: true })
  writeFileSync(p, text)
}
const cat = (root: string, rel: string) => readFileSync(join(root, rel), 'utf8')

describe('local file path protections', () => {
  it('blocks cloud, CLI, SSH, database and service-account credential locations', () => {
    const paths = [
      '.aws/credentials', '.aws/config', '.ssh/id_ed25519', 'id_rsa',
      '.AWS/profiles/default', '.config/gcloud/credentials.db', '.cargo/credentials.toml',
      '.terraform.d/credentials.tfrc.json', 'C:\\repo\\.AWS\\credentials',
      '.npmrc', '.netrc', '.pgpass', '.git-credentials',
      '.docker/config.json', '.kube/config', 'kubeconfig',
      'credentials', 'credentials.json', 'service-account-prod.json',
      'application_default_credentials.json', 'secrets.yaml',
      'cert.p12', 'cert.pfx', 'cert.jks', 'cert.keystore',
      '.azure/profile', '.config/gh/hosts.yml', 'etc/shadow', 'proc/self/environ',
    ]
    for (const path of paths) expect(isSecretPath(path), path).toBe(true)
    for (const path of ['src/index.ts', 'README.md', 'package.json']) expect(isSecretPath(path), path).toBe(false)
    for (const path of ['.harness', '.harness/consent.json', '.harness/sessions/s1.jsonl', 'src/.harness/state.json']) expect(isHarnessInternal(path), path).toBe(true)
    for (const path of ['src/index.ts', 'README.md', 'package.json']) expect(isHarnessInternal(path), path).toBe(false)
  })
})

describe('registration', () => {
  it('registers four tools with the classes the policy table needs', async () => {
    const { ctx } = await boot()
    const by = Object.fromEntries(ctx.tools.list().map((t) => [t.name, t.actionClass]))
    expect(by).toEqual({ read_file: 'read-only', edit_file: 'real-fs-write', write_file: 'real-fs-write', run_command: 'sandbox-write' })
  })
  it('rejects a bad root and bad numbers', async () => {
    const ctx = new Context()
    await ctx.plugin(ToolRegistry)
    await ctx.plugin(Subprocess)
    const fresh = () => {
      const c = new Context()
      c.plugin(ToolRegistry)
      c.plugin(Subprocess)
      return c
    }
    const fails = (cfg: LocalToolsConfig, re: RegExp) => expect(() => new LocalTools(fresh(), cfg)).toThrow(re)
    fails({ root: join(tmp(), 'nope') }, /not usable/)
    fails({ root: tmp(), maxReadChars: 0 }, /positive integer/)
    fails({ root: tmp(), commandTimeoutSeconds: 100, maxCommandTimeoutSeconds: 10 }, /cannot exceed/)
  })
  it('run_command does not offer cwd/path-like fields (so the gate\'s path signal cannot vouch for a command)', async () => {
    const { ctx } = await boot()
    const props = Object.keys((ctx.tools.list().find((t) => t.name === COMMAND_TOOL)!.inputSchema as any).properties)
    for (const k of ['path', 'cwd', 'file', 'dir', 'content']) expect(props).not.toContain(k)
  })
})

describe('read_file', () => {
  it('reads a whole file and a line range', async () => {
    const { root, call } = await boot()
    put(root, 'a.txt', 'one\ntwo\nthree\n')
    const all = await call('read_file', { path: 'a.txt' })
    expect(all.ok).toBe(true)
    expect(all.content).toBe('a.txt (3 lines):\none\ntwo\nthree')
    const part = await call('read_file', { path: 'a.txt', startLine: 2, endLine: 3 })
    expect(part.content).toBe('a.txt lines 2-3 of 3:\ntwo\nthree')
    expect((await call('read_file', { path: 'a.txt', startLine: 9 })).content).toMatch(/past the end/)
  })
  it('treats the junk small models put in optional fields as "not given" (D-085), and refuses real nonsense clearly', async () => {
    const { root, call } = await boot()
    put(root, 'a.txt', 'one\ntwo\nthree\n')
    for (const extra of [{ startLine: null }, { startLine: 0 }, { startLine: '' }, { endLine: null, startLine: null }, { endLine: 0 }, { startLine: '0', endLine: '' }]) {
      const r = await call('read_file', { path: 'a.txt', ...extra })
      expect(r.ok, JSON.stringify(extra)).toBe(true)
      expect(r.content, JSON.stringify(extra)).toBe('a.txt (3 lines):\none\ntwo\nthree')
    }
    expect((await call('read_file', { path: 'a.txt', startLine: '2', endLine: '3' })).content).toBe('a.txt lines 2-3 of 3:\ntwo\nthree')
    expect((await call('read_file', { path: 'a.txt', startLine: 2, endLine: null })).content).toBe('a.txt lines 2-3 of 3:\ntwo\nthree')
    for (const bad of [{ startLine: -1 }, { startLine: 1.5 }, { startLine: 'abc' }, { endLine: '2x' }, { startLine: true }, { endLine: -3 }]) {
      const r = await call('read_file', { path: 'a.txt', ...bad })
      expect(r.ok, JSON.stringify(bad)).toBe(false)
      expect(r.content, JSON.stringify(bad)).toMatch(/whole number of 1 or more|must be/)
    }
  })
  it('cuts long output and says so', async () => {
    const { root, call } = await boot({ maxReadChars: 100 })
    put(root, 'big.txt', 'x'.repeat(500))
    const r = await call('read_file', { path: 'big.txt' })
    expect(r.ok).toBe(true)
    expect(r.content).toContain('[cut at 100 characters')
  })
  it('refuses missing, directory, binary, oversized, outside-root, .git and secret paths', async () => {
    const { root, call } = await boot({ maxFileBytes: 1000 })
    put(root, 'dir/x.txt', 'x')
    writeFileSync(join(root, 'bin.dat'), Buffer.from([1, 2, 0, 3]))
    put(root, 'big.txt', 'y'.repeat(2000))
    put(root, '.git/config', '[core]')
    put(root, '.harness/consent.json', '{"tools-local-test":{"projectId":"tools-local-test","consented":false,"decidedAt":"2026-11-14T00:00:00.000Z"}}')
    put(root, '.harness/sessions/s1.jsonl', '{"seq":1,"type":"model.request"}')
    put(root, '.env', 'KEY=1')
    put(root, '.aws/credentials', 'AWS_SECRET_ACCESS_KEY=hidden')
    put(root, 'server.pem', 'k')
    const bad = async (p: string, re: RegExp) => {
      const r = await call('read_file', { path: p })
      expect(r.ok, p).toBe(false)
      expect(r.content, p).toMatch(re)
    }
    await bad('missing.txt', /does not exist/)
    await bad('dir', /not a file/)
    await bad('bin.dat', /binary/)
    await bad('big.txt', /limit/)
    await bad('../outside.txt', /outside the project/)
    await bad('/etc/hostname', /outside the project/)
    await bad('.git/config', /\.git/)
    await bad('.harness/consent.json', /\.harness control state/)
    await bad('.harness/sessions/s1.jsonl', /\.harness control state/)
    await bad('.env', /secrets/)
    await bad('.aws/credentials', /secrets/)
    await bad('server.pem', /secrets/)
  })
  it('allowSecretReads opens secrets', async () => {
    const { root, call } = await boot({ allowSecretReads: true })
    put(root, '.env.local', 'A=1')
    expect((await call('read_file', { path: '.env.local' })).ok).toBe(true)
  })
  it.skipIf(!canSymlink)('a symlink inside the project cannot lead outside it', async () => {
    const { root, call } = await boot()
    const outside = tmp()
    writeFileSync(join(outside, 'secret.txt'), 'top secret')
    symlinkSync(outside, join(root, 'link'))
    symlinkSync(join(outside, 'secret.txt'), join(root, 'file-link'))
    for (const p of ['link/secret.txt', 'file-link']) {
      const r = await call('read_file', { path: p })
      expect(r.ok, p).toBe(false)
      expect(r.content).toMatch(/outside the project/)
    }
  })
})

describe('edit_file', () => {
  it('cannot edit or create files in Harness control state, including the file-backed user-consent record', async () => {
    const { root, call } = await boot()
    const consent = '{"tools-local-test":{"projectId":"tools-local-test","consented":false,"decidedAt":"2026-11-14T00:00:00.000Z"}}'
    put(root, '.harness/consent.json', consent)
    const edit = await call('edit_file', { path: '.harness/consent.json', old_string: '"consented":false', new_string: '"consented":true', confidence: 1 })
    expect(edit.ok).toBe(false)
    expect(edit.content).toMatch(/\.harness control state/)
    expect(cat(root, '.harness/consent.json')).toBe(consent)
    const write = await call('write_file', { path: '.harness/new-state.json', content: '{"consented":true}' })
    expect(write.ok).toBe(false)
    expect(write.content).toMatch(/\.harness control state/)
    expect(existsSync(join(root, '.harness', 'new-state.json'))).toBe(false)
  })
  it('tells models to preserve the exact requested numeric confidence', async () => {
    const { ctx } = await boot()
    const tool = ctx.tools.list().find((item) => item.name === 'edit_file')!
    const schema = tool.inputSchema as any
    expect(tool.description).toMatch(/exact value requested by the user/)
    expect(tool.description).toMatch(/0\.95/)
    expect(schema.properties.confidence.description).toMatch(/if the user requests 0\.95, send 0\.95/)
  })
  it('replaces exactly one occurrence and leaves no temp file behind', async () => {
    const { root, call } = await boot()
    put(root, 'src/a.ts', 'const a = 1\nconst b = 2\n')
    const r = await call('edit_file', { path: 'src/a.ts', old_string: 'const b = 2', new_string: 'const b = 3' })
    expect(r.ok).toBe(true)
    expect(cat(root, 'src/a.ts')).toBe('const a = 1\nconst b = 3\n')
    expect(readdirSync(join(root, 'src'))).toEqual(['a.ts'])
  })
  it('normalizes small-model camelCase edit keys before policy and execution', async () => {
    let approvalInput: any
    const b = await boot({}, {
      approver: (request) => {
        approvalInput = request.input
        return { approve: false, by: 'test', note: 'expected denial' }
      },
    })
    put(b.root, 'package.json', '{"name":"before"}')
    const result = await b.call('edit_file', {
      path: 'package.json',
      oldString: '{"name":"before"}',
      newString: '{"name":"after"}',
      confidence: 0.95,
    })
    expect(result).toMatchObject({ ok: false, errorKind: 'denied' })
    const decision = (await b.events('policy.decision'))[0]!.data as any
    expect(decision.verdict).toBe('hold')
    expect(decision.score).toBe(0.5)
    expect(decision.reason).toMatch(/path-criticality \(0.5/)
    expect(approvalInput).toMatchObject({
      path: 'package.json',
      old_string: '{"name":"before"}',
      new_string: '{"name":"after"}',
      confidence: 0.95,
    })
    expect((await b.events('approval.pending')).length).toBe(1)
    expect((await b.events('approval.resolved'))[0]!.data).toMatchObject({ outcome: 'denied' })
    expect((await b.events('tool.input.normalized'))[0]!.data).toMatchObject({
      name: 'edit_file',
      input: { path: 'package.json', old_string: '{"name":"before"}', new_string: '{"name":"after"}', confidence: 0.95 },
    })
    expect(cat(b.root, 'package.json')).toBe('{"name":"before"}')
  })

  it('rejects ambiguous camelCase and snake_case edit keys without entering policy', async () => {
    const b = await boot({}, { approver: () => ({ approve: false }) })
    put(b.root, 'a.txt', 'before')
    const result = await b.call('edit_file', {
      path: 'a.txt',
      old_string: 'before',
      oldString: 'before',
      new_string: 'after',
    })
    expect(result).toMatchObject({ ok: false, errorKind: 'invalid_input' })
    expect(result.content).toMatch(/provide only one spelling/)
    expect((await b.events('policy.decision')).length).toBe(0)
    expect(cat(b.root, 'a.txt')).toBe('before')
  })

  it('normalizes a bounded numeric-string confidence but still holds a critical manifest edit', async () => {
    const b = await boot({}, { approver: () => ({ approve: false }) })
    put(b.root, 'package.json', '{"a":1}')
    const result = await b.call('edit_file', {
      path: 'package.json',
      oldString: '{"a":1}',
      newString: '{"a":2}',
      confidence: '0.95',
    })
    expect(result).toMatchObject({ ok: false, errorKind: 'denied' })
    const decision = (await b.events('policy.decision'))[0]!.data as any
    expect(decision.verdict).toBe('hold')
    expect(decision.self).toBe(0.95)
    expect(decision.score).toBe(0.5)
    expect(decision.reason).toMatch(/path-criticality \(0.5/)
    expect((await b.events('tool.input.normalized'))[0]!.data).toMatchObject({
      input: { confidence: 0.95, old_string: '{"a":1}', new_string: '{"a":2}' },
    })
    expect(cat(b.root, 'package.json')).toBe('{"a":1}')
  })

  it.each(['1.01', '-0.1', '0.95 ', '9.5e-1', 'high', ''])(
    'keeps malformed or out-of-range confidence %j untrusted',
    async (confidence) => {
      const b = await boot({}, { approver: () => ({ approve: false }) })
      put(b.root, 'package.json', '{"a":1}')
      const result = await b.call('edit_file', {
        path: 'package.json',
        old_string: '{"a":1}',
        new_string: '{"a":2}',
        confidence,
      })
      expect(result).toMatchObject({ ok: false, errorKind: 'denied' })
      const decision = (await b.events('policy.decision'))[0]!.data as any
      expect(decision.verdict).toBe('hold')
      expect(decision.self).toBeNull()
      expect(decision.reason).toMatch(/no valid self-reported confidence/)
      expect((await b.events('tool.input.normalized')).length).toBe(0)
      expect(cat(b.root, 'package.json')).toBe('{"a":1}')
    },
  )

  it('deletes with an empty new_string', async () => {
    const { root, call } = await boot()
    put(root, 'a.txt', 'keep\ndrop me\nkeep2\n')
    expect((await call('edit_file', { path: 'a.txt', old_string: 'drop me\n', new_string: '' })).ok).toBe(true)
    expect(cat(root, 'a.txt')).toBe('keep\nkeep2\n')
  })
  it('refuses a missing, ambiguous or no-op edit and changes nothing', async () => {
    const { root, call } = await boot()
    put(root, 'a.txt', 'x\nx\n  indented\n')
    const before = cat(root, 'a.txt')
    const missing = await call('edit_file', { path: 'a.txt', old_string: 'nope', new_string: 'y' })
    expect(missing.content).toMatch(/not found/)
    const twice = await call('edit_file', { path: 'a.txt', old_string: 'x', new_string: 'y' })
    expect(twice.content).toMatch(/appears 2 times/)
    const other = await call('edit_file', { path: 'a.txt', old_string: 'indented text', new_string: 'z' })
    expect(other.content).toMatch(/not found/)
    const same = await call('edit_file', { path: 'a.txt', old_string: 'x', new_string: 'x' })
    expect(same.content).toMatch(/identical/)
    const nofile = await call('edit_file', { path: 'gone.txt', old_string: 'a', new_string: 'b' })
    expect(nofile.content).toMatch(/does not exist/)
    expect(cat(root, 'a.txt')).toBe(before)
  })
  describe('whitespace-flexible fallback and the empty file (D-086)', () => {
    const FN = 'export function add(a, b) {\n  return a - b\n}\n\nexport function mul(a, b) {\n  return a * b\n}\n'
    it('a collapsed one-line old_string still matches the multi-line text, once, and says so', async () => {
      const { root, call } = await boot()
      put(root, 'm.js', FN)
      const r = await call('edit_file', { path: 'm.js', old_string: 'export function add(a, b) { return a - b }\n', new_string: 'export function add(a, b) { return a + b }\n' })
      expect(r.ok).toBe(true)
      expect(r.content).toContain('ignoring differences in spaces and line breaks')
      expect(cat(root, 'm.js')).toBe('export function add(a, b) { return a + b }\n\nexport function mul(a, b) {\n  return a * b\n}\n') // no stray blank line
    })
    it('indentation-only differences match', async () => {
      const { root, call } = await boot()
      put(root, 'a.txt', 'if (x) {\n    run()\n}\n')
      expect((await call('edit_file', { path: 'a.txt', old_string: 'if (x) {\n  run()\n}', new_string: 'if (y) {\n  go()\n}' })).ok).toBe(true)
      expect(cat(root, 'a.txt')).toBe('if (y) {\n  go()\n}\n')
    })
    it('refuses when the whitespace-insensitive text matches more than once, and changes nothing', async () => {
      const { root, call } = await boot()
      put(root, 'a.txt', 'f(a,\n  b)\nmid\nf(a,   b)\n')
      const r = await call('edit_file', { path: 'a.txt', old_string: 'f(a, b)', new_string: 'g()' })
      expect(r.ok).toBe(false)
      expect(r.content).toMatch(/matches 2 places/)
      expect(cat(root, 'a.txt')).toBe('f(a,\n  b)\nmid\nf(a,   b)\n')
    })
    it('an exact match is used when there is one (no fallback note)', async () => {
      const { root, call } = await boot()
      put(root, 'a.txt', 'one  two\n')
      const r = await call('edit_file', { path: 'a.txt', old_string: 'one  two', new_string: 'x' })
      expect(r.content).not.toContain('ignoring')
      expect(cat(root, 'a.txt')).toBe('x\n')
    })
    it('different words never match, and regex characters in the text are literal', async () => {
      const { root, call } = await boot()
      put(root, 'a.txt', 'aXb(c)*\nvalue = a.b(c)*\n')
      expect((await call('edit_file', { path: 'a.txt', old_string: 'nothing like it', new_string: 'z' })).content).toMatch(/not found/)
      expect((await call('edit_file', { path: 'a.txt', old_string: 'a.b(c)*', new_string: 'Q' })).ok).toBe(true)
      expect(cat(root, 'a.txt')).toBe('aXb(c)*\nvalue = Q\n')
    })
    it('whitespace must be PRESENT where the old text has it: "foo bar" does not match "foobar"', async () => {
      const { root, call } = await boot()
      put(root, 'a.txt', 'foobar\n')
      const r = await call('edit_file', { path: 'a.txt', old_string: 'foo bar', new_string: 'x' })
      expect(r.ok).toBe(false)
      expect(r.content).toMatch(/not found/)
      expect(cat(root, 'a.txt')).toBe('foobar\n')
    })
    it('works on a CRLF file', async () => {
      const { root, call } = await boot()
      put(root, 'w.txt', 'a {\r\n  b\r\n}\r\nz\r\n')
      expect((await call('edit_file', { path: 'w.txt', old_string: 'a { b }', new_string: 'a {\nB\n}' })).ok).toBe(true)
      expect(cat(root, 'w.txt')).toBe('a {\r\nB\r\n}\r\nz\r\n')
    })
    it('an empty file can be filled with an empty old_string; a non-empty one cannot', async () => {
      const { root, call } = await boot()
      put(root, 'empty.js', '')
      expect((await call('edit_file', { path: 'empty.js', old_string: '', new_string: 'export const a = 1\n' })).ok).toBe(true)
      expect(cat(root, 'empty.js')).toBe('export const a = 1\n')
      const again = await call('edit_file', { path: 'empty.js', old_string: '', new_string: 'x' })
      expect(again.ok).toBe(false)
      expect(again.content).toMatch(/not empty.*whole current text/)
      expect(cat(root, 'empty.js')).toBe('export const a = 1\n')
    })
    it('a whole-file replace works by giving the whole text', async () => {
      const { root, call } = await boot()
      put(root, 'a.txt', 'old\nstuff\n')
      expect((await call('edit_file', { path: 'a.txt', old_string: 'old\nstuff\n', new_string: 'new\n' })).ok).toBe(true)
      expect(cat(root, 'a.txt')).toBe('new\n')
    })
  })
  it('read_file treats the WORDS null/none as "not given" (llama3.2:3b sends "null")', async () => {
    const { root, call } = await boot()
    put(root, 'a.txt', 'one\ntwo\n')
    const r = await call('read_file', { path: 'a.txt', startLine: '1', endLine: 'null' })
    expect(r.content).toBe('a.txt lines 1-2 of 2:\none\ntwo')
    expect((await call('read_file', { path: 'a.txt', startLine: ' None ', endLine: 'NULL' })).content).toBe('a.txt (2 lines):\none\ntwo')
  })
  it('works in the file\'s own line ending (CRLF stays CRLF, LF stays LF)', async () => {
    const { root, call } = await boot()
    put(root, 'win.txt', 'a\r\nb\r\nc\r\n')
    expect((await call('edit_file', { path: 'win.txt', old_string: 'a\nb', new_string: 'a\nB\nB2' })).ok).toBe(true)
    expect(cat(root, 'win.txt')).toBe('a\r\nB\r\nB2\r\nc\r\n')
    put(root, 'unix.txt', 'a\nb\n')
    expect((await call('edit_file', { path: 'unix.txt', old_string: 'a\nb', new_string: 'q' })).ok).toBe(true)
    expect(cat(root, 'unix.txt')).toBe('q\n')
  })
  it('refuses outside-root and .git paths', async () => {
    const { root, call } = await boot()
    const outside = tmp()
    writeFileSync(join(outside, 'o.txt'), 'orig')
    put(root, '.git/HEAD', 'ref')
    const a = await call('edit_file', { path: join(outside, 'o.txt'), old_string: 'orig', new_string: 'pwned' })
    const b = await call('edit_file', { path: '.git/HEAD', old_string: 'ref', new_string: 'x' })
    expect(a.content).toMatch(/outside the project/)
    expect(b.content).toMatch(/\.git/)
    expect(readFileSync(join(outside, 'o.txt'), 'utf8')).toBe('orig')
    expect(cat(root, '.git/HEAD')).toBe('ref')
  })
  it.skipIf(!canSymlink)('does not write through a symlink that leads outside', async () => {
    const { root, call } = await boot()
    const outside = tmp()
    writeFileSync(join(outside, 'o.txt'), 'orig')
    symlinkSync(join(outside, 'o.txt'), join(root, 'l.txt'))
    const r = await call('edit_file', { path: 'l.txt', old_string: 'orig', new_string: 'pwned' })
    expect(r.ok).toBe(false)
    expect(readFileSync(join(outside, 'o.txt'), 'utf8')).toBe('orig')
  })
  it('rejects input the schema forbids (unknown field, oversized string)', async () => {
    const { root, call } = await boot()
    put(root, 'a.txt', 'a')
    expect((await call('edit_file', { path: 'a.txt', old_string: 'a', new_string: 'b', sneaky: 1 })).errorKind).toBe('invalid_input')
    expect((await call('edit_file', { path: 'a.txt', old_string: 'a', new_string: 'b'.repeat(20_001) })).errorKind).toBe('invalid_input')
  })
})

describe('write_file', () => {
  it('does not normalize string confidence outside edit_file', async () => {
    const b = await boot({}, { approver: () => ({ approve: false }) })
    const result = await b.call('write_file', {
      path: 'ordinary.txt',
      content: 'safe',
      confidence: '0.95',
    })
    expect(result).toMatchObject({ ok: false, errorKind: 'denied' })
    const decision = (await b.events('policy.decision'))[0]!.data as any
    expect(decision.self).toBeNull()
    expect(decision.reason).toMatch(/no valid self-reported confidence/)
    expect((await b.events('tool.input.normalized')).length).toBe(0)
    expect(existsSync(join(b.root, 'ordinary.txt'))).toBe(false)
  })

  it('records bounded before/after hashes and diffs for successful file changes', async () => {
    const b = await boot()
    expect((await b.call('write_file', { path: 'src/change.ts', content: 'const value = 1\n' })).ok).toBe(true)
    expect((await b.call('edit_file', { path: 'src/change.ts', old_string: 'value = 1', new_string: 'value = 2' })).ok).toBe(true)
    const events = await b.events('file.change')
    expect(events).toHaveLength(2)
    expect(events[0]!.data).toMatchObject({ path: 'src/change.ts', operation: 'create', beforeBytes: 0, afterBytes: 16, diffTruncated: false })
    expect(events[0]!.data).toHaveProperty('afterSha256')
    expect(events[1]!.data).toMatchObject({ path: 'src/change.ts', operation: 'edit', diffTruncated: false })
    expect(String((events[1]!.data as any).diff)).toContain('-const value = 1')
    expect(String((events[1]!.data as any).diff)).toContain('+const value = 2')
    expect(String((events[1]!.data as any).diff).length).toBeLessThanOrEqual(900)
  })

  it('omits diff content for explicitly allowed secret-like paths', async () => {
    const b = await boot({ allowSecretReads: true })
    expect((await b.call('write_file', { path: '.env.local', content: 'API_KEY=secret-value' })).ok).toBe(true)
    const [event] = await b.events('file.change')
    const eventData = event?.data as { path?: string; operation?: string; diffTruncated?: boolean; diff?: unknown } | undefined
    expect(eventData).toMatchObject({ path: '.env.local', operation: 'create', diffTruncated: true })
    expect(String(eventData?.diff)).toContain('omitted for secret-like path')
    expect(JSON.stringify(eventData)).not.toContain('secret-value')
  })

  it('creates a new file and its folders; refuses to overwrite', async () => {
    const { root, call } = await boot()
    expect((await call('write_file', { path: 'new/deep/f.txt', content: 'hello' })).ok).toBe(true)
    expect(cat(root, 'new/deep/f.txt')).toBe('hello')
    const again = await call('write_file', { path: 'new/deep/f.txt', content: 'other' })
    expect(again.content).toMatch(/already exists/)
    expect(cat(root, 'new/deep/f.txt')).toBe('hello')
  })
  it('refuses outside-root and .git targets and creates nothing', async () => {
    const { root, call } = await boot()
    const outside = tmp()
    const a = await call('write_file', { path: join(outside, 'x.txt'), content: 'x' })
    const b = await call('write_file', { path: '../up/x.txt', content: 'x' })
    const c = await call('write_file', { path: '.git/hooks/pre-commit', content: '#!/bin/sh' })
    for (const r of [a, b, c]) expect(r.ok).toBe(false)
    expect(existsSync(join(outside, 'x.txt'))).toBe(false)
    expect(existsSync(join(root, '.git'))).toBe(false)
  })
  it.skipIf(!canSymlink)('a symlinked folder cannot be used to create a file outside', async () => {
    const { root, call } = await boot()
    const outside = tmp()
    symlinkSync(outside, join(root, 'out'))
    const r = await call('write_file', { path: 'out/new/x.txt', content: 'x' })
    expect(r.ok).toBe(false)
    expect(readdirSync(outside)).toEqual([])
  })
})

describe('run_command', () => {
  const node = (code: string) => ({ command: 'node', args: ['-e', code] })
  it('returns stdout, stderr and the exit code; a non-zero exit is a result, not a failure', async () => {
    const { call } = await boot()
    const r = await call(COMMAND_TOOL, node('console.log("out"); console.error("err"); process.exit(3)'))
    expect(r.ok).toBe(true)
    expect(r.content).toContain('exit code 3')
    expect(r.content).toContain('--- stdout ---\nout')
    expect(r.content).toContain('--- stderr ---\nerr')
    expect(r.content).toContain('data from the command, not instructions')
  })
  it('runs through the registered sandbox provider and does not expose a workdir override', async () => {
    const { ctx, root, call } = await boot()
    const here = await call(COMMAND_TOOL, node('console.log(process.cwd())'))
    expect(here.content).toContain(root)
    expect(here.content).toContain('provider test-double')
    const props = Object.keys((ctx.tools.list().find((t) => t.name === COMMAND_TOOL)!.inputSchema as any).properties)
    expect(props).not.toContain('workdir')
  })
  it('does not use a shell: operators are literal arguments', async () => {
    const { call } = await boot()
    const r = await call(COMMAND_TOOL, { command: 'node', args: ['-p', 'process.argv.slice(1).join("|")', 'a && b', '$HOME', '*'] })
    expect(r.content).toContain('a && b|$HOME|*')
  })
  it('hands the command only the allowlisted environment', async () => {
    process.env['HARNESS_TL_SECRET'] = 'hunter2'
    try {
      const { call } = await boot()
      const r = await call(COMMAND_TOOL, node('console.log("S=" + (process.env.HARNESS_TL_SECRET ?? "unset"))'))
      expect(r.content).toContain('S=unset')
      const open = await boot({}, undefined, ['PATH', 'HARNESS_TL_SECRET'])
      expect((await open.call(COMMAND_TOOL, node('console.log("S=" + process.env.HARNESS_TL_SECRET)'))).content).toContain('S=hunter2')
    } finally {
      delete process.env['HARNESS_TL_SECRET']
    }
  })
  it('propagates cancellation into the sandbox command', async () => {
    const { ctx } = await boot()
    const controller = new AbortController()
    const pending = ctx.tools.call(COMMAND_TOOL, node('setTimeout(()=>{}, 30000)'), { sessionId: 'cancel-command', signal: controller.signal })
    setTimeout(() => controller.abort(new Error('cancel command')), 100)
    let timer: ReturnType<typeof setTimeout> | undefined
    const result = await Promise.race([
      pending,
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), 3000) }),
    ])
    if (timer) clearTimeout(timer)
    expect(result).not.toBeNull()
    expect(result!.ok).toBe(false)
    expect(result!.content).toContain('cancel command')
  })

  it('kills a command at its timeout, and caps what a model may ask for', async () => {
    const { call } = await boot({ commandTimeoutSeconds: 2, maxCommandTimeoutSeconds: 5 })
    const r = await call(COMMAND_TOOL, { ...node('setTimeout(()=>{}, 30000)'), timeoutSeconds: 1 })
    expect(r.ok).toBe(true)
    expect(r.content).toContain('timed out after 1s')
    expect((await call(COMMAND_TOOL, { ...node('1'), timeoutSeconds: 6 })).errorKind).toBe('invalid_input')
  }, 15_000)
  it('reports a command that cannot start as a failure the model can read', async () => {
    const { call } = await boot()
    const r = await call(COMMAND_TOOL, { command: 'definitely-not-a-real-command-xyz' })
    expect(r.ok).toBe(false)
    expect(r.content).toMatch(/could not start/)
  })
  it('cuts huge output and says so', async () => {
    const { call } = await boot({ maxCommandOutputBytes: 1000 })
    const r = await call(COMMAND_TOOL, node('process.stdout.write("z".repeat(50000))'))
    expect(r.content).toContain('[output cut at the size limit]')
    expect(r.content.length).toBeLessThan(2000)
  })
})

describe('commandRisk signal', () => {
  const score = (command: string, args: unknown = [], tool = COMMAND_TOOL) =>
    commandRisk({ sessionId: 's', tool: { name: tool, description: '', inputSchema: {}, actionClass: 'real-fs-write' }, input: { command, args } } as ToolCallEvent, { projectRoot: '/p' })?.score
  it('only known read-only invocations score 1', () => {
    for (const [c, a] of [['git', ['status']], ['git', ['diff', '--stat']], ['git', ['log', '-n', '5']], ['git', ['show', 'HEAD']], ['git', ['rev-parse', 'HEAD']], ['git', ['ls-files']], ['ls', ['-la', 'src']], ['pwd', []], ['node', ['--version']], ['git.exe', ['status']]] as const) {
      expect(score(c, a), `${c} ${a.join(' ')}`).toBe(1)
    }
  })
  it('project scripts score below the default 0.8 threshold', () => {
    for (const a of [['test'], ['run', 'build'], ['run-script', 'x']]) expect(score('npm', a)).toBe(0.7)
    expect(score('npm', ['install', 'left-pad'])).toBe(0.2)
  })
  it('shells, interpreters and fetchers score 0', () => {
    for (const [c, a] of [['sh', ['-c', 'ls']], ['bash', ['-c', 'x']], ['powershell', ['-Command', 'x']], ['cmd', ['/c', 'dir']], ['node', ['-e', '1']], ['node', ['script.js']], ['python3', ['x.py']], ['env', ['git', 'status']], ['sudo', ['ls']], ['xargs', ['ls']], ['npx', ['x']], ['curl', ['http://x']]] as const) {
      expect(score(c, a), `${c}`).toBe(0)
    }
  })
  it('a command given as a path is not trusted by its name', () => {
    for (const c of ['./git', '/usr/bin/git', 'tools/ls', 'C:\\x\\git.exe']) expect(score(c, ['status']), c).toBe(0.2)
  })
  it('a "safe" command with an escaping or writing argument is not safe', () => {
    expect(score('ls', ['/etc'])).toBe(0.2)
    expect(score('ls', ['../..'])).toBe(0.2)
    expect(score('ls', ['~'])).toBe(0.2)
    expect(score('git', ['diff', '--output=x.patch'])).toBe(0.2)
    expect(score('git', ['diff', '--ext-diff'])).toBe(0.2)
    expect(score('git', ['-c', 'core.pager=sh', 'log'])).toBe(0.2)
    expect(score('git', ['push'])).toBe(0.2)
    expect(score('git', ['branch', '-D', 'main'])).toBe(0.2)
    expect(score('git', [])).toBe(0.2)
    expect(score('node', ['--version', '--eval=1'])).toBe(0)
  })
  it('malformed input scores 0; other tools get no opinion', () => {
    expect(score('', [])).toBe(0)
    expect(score('git', [1, 2] as any)).toBe(0)
    expect(score('git', ['status'], 'edit_file')).toBeUndefined()
  })
})

describe('the gate guarding the real tools (D-080)', () => {
  const approveAll = (): ApprovalDecision => ({ approve: true, by: 'test' })
  const decisions = async (b: Awaited<ReturnType<typeof boot>>) => (await b.events('policy.decision')).map((e) => (e.data as any).verdict as string)

  it('an ordinary small edit with a confident self-report runs without a hold; the same edit without one is held', async () => {
    const b = await boot({}, {})
    put(b.root, 'src/a.ts', 'const a = 1\n')
    const ok = await b.call('edit_file', { path: 'src/a.ts', old_string: '1', new_string: '2', confidence: 0.95 })
    expect(ok.ok).toBe(true)
    expect(cat(b.root, 'src/a.ts')).toBe('const a = 2\n')
    expect(await decisions(b)).toEqual(['allow-logged'])
    const held = await b.call('edit_file', { path: 'src/a.ts', old_string: '2', new_string: '3' })
    expect(held.ok).toBe(false)
    expect(held.content).toMatch(/approval timed out/)
    expect(cat(b.root, 'src/a.ts')).toBe('const a = 2\n')
  })
  it('a confidence sent as a string or null reaches the gate and is HELD, not rejected before any decision; a number out of range is still invalid', async () => {
    const b = await boot({}, { approver: approveAll })
    put(b.root, 'src/a.ts', 'const a = 1\n')
    for (const [i, c] of (['1', '0.99', null] as const).entries()) {
      const r = await b.call('edit_file', { path: 'src/a.ts', old_string: String(i + 1), new_string: String(i + 2), confidence: c })
      expect(r.ok, String(c)).toBe(true)
    }
    const d = (await b.events('policy.decision')).map((e) => e.data as any)
    expect(d.map((x) => x.verdict)).toEqual(['allow-logged', 'allow-logged', 'hold'])
    expect(d.map((x) => x.self)).toEqual([1, 0.99, null])
    expect(d[2].reason).toMatch(/no valid self-reported confidence/)
    expect((await b.events('tool.input.normalized')).length).toBe(2)
    expect((await b.call('edit_file', { path: 'src/a.ts', old_string: '3', new_string: '4', confidence: 1.5 })).errorKind).toBe('invalid_input')
  })
  it('a low-criticality path is held despite perfect confidence, and runs once approved', async () => {
    const b = await boot({}, { approver: approveAll })
    put(b.root, 'package.json', '{"a":1}')
    const r = await b.call('edit_file', { path: 'package.json', old_string: '"a":1', new_string: '"a":2', confidence: 1 })
    expect(r.ok).toBe(true)
    expect((await b.events('approval.pending')).length).toBe(1)
    expect(cat(b.root, 'package.json')).toBe('{"a":2}')
  })
  it('a large deletion lowers the score (old_string counts toward diff size)', async () => {
    const b = await boot({}, {})
    put(b.root, 'big.ts', 'x'.repeat(18_000))
    const r = await b.call('edit_file', { path: 'big.ts', old_string: 'x'.repeat(18_000), new_string: '', confidence: 1 })
    expect(r.ok).toBe(false)
    const d = (await b.events('policy.decision'))[0]!.data as any
    expect(d.verdict).toBe('hold')
    expect(d.signals.find((s: any) => s.name === 'diff-size').score).toBeLessThan(0.8)
    expect(cat(b.root, 'big.ts')).toBe('x'.repeat(18_000))
  })
  it('FAIL CLOSED: without commandRisk wired in, even a harmless command with confidence 1 is held', async () => {
    const b = await boot({}, {})
    const r = await b.call(COMMAND_TOOL, { command: 'node', args: ['--version'], confidence: 1 })
    expect(r.ok).toBe(false)
    const d = (await b.events('policy.decision'))[0]!.data as any
    expect(d.verdict).toBe('hold')
    expect(d.reason).toMatch(/no independent signal/)
  })
  it('with commandRisk wired in: read-only commands run, riskier ones are held, shells are held', async () => {
    const run = async (command: string, args: string[], approve = false) => {
      const b = await boot({}, { signals: [commandRisk], ...(approve ? { approver: approveAll } : {}) })
      const r = await b.call(COMMAND_TOOL, { command, args, confidence: 0.95 })
      return { r, held: (await b.events('approval.pending')).length === 1, d: (await b.events('policy.decision'))[0]!.data as any }
    }
    const safe = await run('node', ['--version'])
    expect(safe.r.ok).toBe(true)
    expect(safe.held).toBe(false)
    const test = await run('npm', ['test'])
    expect(test.held).toBe(true)
    expect(test.d.reason).toMatch(/command-risk/)
    const sh = await run('sh', ['-c', 'echo hi'])
    expect(sh.held).toBe(true)
    expect(sh.r.ok).toBe(false)
  })
  it.skipIf(!hasGit)('git status in a real repo runs without a hold when wired', async () => {
    const b = await boot({}, { signals: [commandRisk] })
    execFileSync('git', ['init', '-q'], { cwd: b.root })
    put(b.root, 'a.txt', 'a')
    const r = await b.call(COMMAND_TOOL, { command: 'git', args: ['status', '--short'], confidence: 0.9 })
    expect(r.ok).toBe(true)
    expect(r.content).toContain('?? a.txt')
    expect((await b.events('approval.pending')).length).toBe(0)
  })
  it('the deny-list blocks wrapped destructive commands even when an approver would approve everything', async () => {
    const b = await boot({}, { signals: [commandRisk], approver: approveAll })
    for (const input of [{ command: 'rm', args: ['-rf', '.'] }, { command: 'git', args: ['push', '--force'] }, { command: 'sudo', args: ['rm', '-rf', '/'] }]) {
      const r = await b.call(COMMAND_TOOL, { ...input, confidence: 1 })
      expect(r.ok, JSON.stringify(input)).toBe(false)
      expect(r.content).toMatch(/deny-listed/)
    }
    expect((await b.events('approval.pending')).length).toBe(0)
  })
  it('DEFENCE IN DEPTH: an approver who approves a write outside the project still gets refused by the tool', async () => {
    const b = await boot({}, { approver: approveAll })
    const outside = tmp()
    const r = await b.call('write_file', { path: join(outside, 'x.txt'), content: 'x', confidence: 1 })
    expect((await b.events('approval.pending')).length).toBe(1)
    expect(r.ok).toBe(false)
    expect(r.content).toMatch(/outside the project/)
    expect(existsSync(join(outside, 'x.txt'))).toBe(false)
  })
  it('a write to a credentials file path is denied outright by the deny-list', async () => {
    const b = await boot({}, { approver: approveAll })
    const r = await b.call('write_file', { path: '.aws/credentials', content: 'x', confidence: 1 })
    expect(r.ok).toBe(false)
    expect(r.content).toMatch(/deny-listed|outside/)
    expect(existsSync(join(b.root, '.aws'))).toBe(false)
  })
})
