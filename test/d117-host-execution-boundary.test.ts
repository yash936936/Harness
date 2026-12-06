import { readdirSync, readFileSync, statSync } from 'node:fs'
import { relative, join } from 'node:path'
import { describe, expect, it } from 'vitest'

const sourceRoot = join(__dirname, '..', 'src')

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name)
    const stat = statSync(path)
    if (stat.isDirectory()) return sourceFiles(path)
    return /\.(?:[cm]?ts|tsx|js|mjs|cjs)$/.test(name) ? [path] : []
  })
}

describe('D-117 host process execution boundary', () => {
  it('keeps direct child_process imports inside the isolated subprocess service', () => {
    const imports = sourceFiles(sourceRoot).flatMap((path) => {
      const source = readFileSync(path, 'utf8')
      const hasProcessImport = /(?:from\s+|import\s*\(|require\s*\()\s*['"](?:node:)?child_process(?:\/[^'"]*)?['"]/.test(source)
      return hasProcessImport ? [relative(sourceRoot, path).replaceAll('\\', '/')] : []
    })

    expect(imports).toEqual(['bundles/subprocess/index.ts'])
  })

  it('keeps the architecture retrieval-memory benchmark independent of host subprocess execution', () => {
    const benchmark = readFileSync(join(__dirname, '..', 'scripts', 'architecture-retrieval-memory-baseline.ts'), 'utf8')
    expect(benchmark).toContain('FixtureRetrievalGrep')
    expect(benchmark).not.toMatch(/from\s+['"][^'"]*subprocess\/index\.js['"]/)
    expect(benchmark).not.toMatch(/from\s+['"][^'"]*retrieval-grep\/index\.js['"]/)
    expect(benchmark).not.toContain('ctx.subprocess')
  })

  it('keeps the generic host subprocess service isolated to the held Crabbox adapter', () => {
    const consumers = sourceFiles(sourceRoot).flatMap((path) => {
      const source = readFileSync(path, 'utf8')
      const importsSubprocess = /from\s+['"][^'"]*subprocess\/index\.js['"]/.test(source)
      return importsSubprocess && !path.endsWith('/bundles/subprocess/index.ts')
        ? [relative(sourceRoot, path).replaceAll('\\', '/')]
        : []
    })

    expect(consumers).toEqual(['bundles/sandbox-crabbox/index.ts'])
  })
})

describe('D-117 evaluation script boundary', () => {
  it('does not expose a host executable through router evaluation', () => {
    const scripts = join(__dirname, '..', 'scripts')
    const evaluation = readFileSync(join(scripts, 'eval-router.ts'), 'utf8')
    const retiredAdapter = readFileSync(join(scripts, 'router-command-backend.ts'), 'utf8')

    expect(evaluation).not.toMatch(/child_process|HARNESS_ROUTER_CMD|HARNESS_ROUTER_FILES|CommandBackend/)
    expect(retiredAdapter).not.toMatch(/child_process|\b(?:spawn|exec|execFile)\s*\(/)
    expect(retiredAdapter).toMatch(/host command execution is disabled under D-117/)
  })
})


describe('D-117 retired host-only scripts', () => {
  it('keeps desktop benchmark and paused-lock scripts fail-closed', () => {
    const scripts = join(__dirname, '..', 'scripts')
    const tauriBenchmark = readFileSync(join(scripts, 'tauri-benchmark.ps1'), 'utf8')
    const pausedLock = readFileSync(join(scripts, 'test-windows-paused-lock.ps1'), 'utf8')

    expect(tauriBenchmark).toContain('disabled under D-117')
    expect(tauriBenchmark).not.toMatch(/npm exec|Start-Process|Stop-Process|Start-Sleep/)
    expect(pausedLock).toContain('disabled under D-117')
    expect(pausedLock).not.toMatch(/PsSuspend|npm run test|vitest\.cmd/)
  })

  it('retires historical desktop benchmarks and Windows host diagnostics', () => {
    const root = join(__dirname, '..')
    const scripts = join(root, 'scripts')
    const diagnostic = readFileSync(join(scripts, 'diagnose-windows-env.cjs'), 'utf8')
    expect(diagnostic).toContain('Disabled under D-117')
    expect(diagnostic).not.toMatch(/child_process|spawnSync|spawn\s*\(|execFile|execSync/)

    const desktop = join(root, 'app', 'desktop', 'bench')
    for (const file of ['measure-electron.mjs', 'measure-tauri.mjs', 'measure-lib.mjs']) {
      const source = readFileSync(join(desktop, file), 'utf8')
      expect(source).toContain('Disabled under D-117/D-115')
      expect(source).not.toMatch(/child_process|spawnSync|spawn\s*\(|execFile|execSync/)
    }
    expect(readFileSync(join(desktop, 'README.md'), 'utf8')).toContain('Disabled under D-117 and D-115')
    expect(JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8')).scripts).toEqual({})
    expect(JSON.parse(readFileSync(join(desktop, 'hello-electron', 'package.json'), 'utf8')).scripts).toEqual({})
    expect(JSON.parse(readFileSync(join(desktop, 'hello-tauri', 'package.json'), 'utf8')).scripts).toEqual({})
  })

  it('restricts D-109 Git provenance entrypoints to an explicit remote sandbox', () => {
    const scripts = join(__dirname, '..', 'scripts')
    const calibration = readFileSync(join(scripts, 'eval-calibrate.ts'), 'utf8')
    const provenance = readFileSync(join(scripts, 'eval-label-provenance.ts'), 'utf8')
    expect(calibration).toContain("process.env.HARNESS_REMOTE_SANDBOX !== '1'")
    expect(calibration).toContain('only inside an explicitly selected remote cloud sandbox')
    expect(provenance).toContain("process.env.HARNESS_REMOTE_SANDBOX !== '1'")
    expect(provenance).toContain('restricted to an explicitly selected remote cloud sandbox')
  })

  it('restricts the process-isolated reservation benchmark to GitHub CI', () => {
    const benchmark = readFileSync(join(__dirname, '..', 'scripts', 'architecture-reservation-baseline.ts'), 'utf8')
    expect(benchmark).toContain("process.env.CI !== 'true'")
    expect(benchmark).toContain('CI-only under D-117')
  })
  it('keeps semantic architecture benchmarks restricted to GitHub Actions', () => {
    const page = readFileSync('scripts/architecture-semantic-page-baseline.ts', 'utf8')
    const reindex = readFileSync('scripts/architecture-semantic-reindex-baseline.ts', 'utf8')
    expect(page).toContain("process.env.CI !== 'true'")
    expect(reindex).toContain("process.env.CI !== 'true'")
  })

})
