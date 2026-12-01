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

  it('keeps the large-file retrieval benchmark independent of host subprocess and ripgrep', () => {
    const benchmark = readFileSync(join(__dirname, '..', 'scripts', 'architecture-retrieval-memory-baseline.ts'), 'utf8')
    expect(benchmark).not.toContain("bundles/subprocess/index.js")
    expect(benchmark).not.toContain("bundles/retrieval-grep/index.js")
    expect(benchmark).toContain('class FixtureRetrievalGrep')
    expect(benchmark).toContain('deterministic in-process fixture candidate lookup')
  })

  it('disables desktop benchmark host builds and process launches under D-117', () => {
    const desktopRoot = join(__dirname, '..', 'app', 'desktop', 'bench')
    const helper = readFileSync(join(desktopRoot, 'measure-lib.mjs'), 'utf8')
    expect(helper).not.toContain('child_process')
    expect(helper).not.toContain('spawn(')
    expect(helper).toContain('assertDesktopBenchmarkDisabled')
    expect(helper).toContain('disabled under D-117')
    for (const name of ['measure-electron.mjs', 'measure-tauri.mjs']) {
      const source = readFileSync(join(desktopRoot, name), 'utf8')
      expect(source).not.toContain('child_process')
      expect(source).toContain('assertDesktopBenchmarkDisabled()')
      expect(source).not.toContain('spawn(')
      expect(source).not.toContain('npm ')
      expect(source).not.toContain('cargo ')
      expect(source).not.toContain('powershell')
    }
  })

  it('disables the host-side D-109 label commit wrapper under D-117', () => {
    const wrapper = readFileSync(join(__dirname, '..', 'scripts', 'commit-eval-labels.ps1'), 'utf8')
    expect(wrapper).toContain('disabled under D-117')
    expect(wrapper).toContain('remote cloud sandbox')
    expect(wrapper).not.toContain('git add')
    expect(wrapper).not.toContain('git commit')
    expect(wrapper).not.toContain('npx tsx')
    expect(wrapper).not.toContain('Start-Process')
    expect(wrapper).not.toContain('child_process')
  })

  it('disables the evaluation-only host router executable under D-117', () => {
    const evaluation = readFileSync(join(__dirname, '..', 'scripts', 'eval-router.ts'), 'utf8')
    const adapter = readFileSync(join(__dirname, '..', 'scripts', 'router-command-backend.ts'), 'utf8')
    expect(evaluation).not.toContain("from './router-command-backend.js'")
    expect(evaluation).toContain('HARNESS_ROUTER_CMD is disabled under D-117')
    expect(adapter).not.toContain('child_process')
    expect(adapter).not.toContain('spawn(')
    expect(adapter).toContain('disabled under D-117')
  })

  it('disables the historical Windows environment probe under D-117', () => {
    const diagnostic = readFileSync(join(__dirname, '..', 'scripts', 'diagnose-windows-env.cjs'), 'utf8')
    expect(diagnostic).not.toMatch(/(?:from\s+|import\s*\(|require\s*\()\s*['"](?:node:)?child_process/)
    expect(diagnostic).toContain('diagnose-windows-env is disabled')
    expect(diagnostic).toContain('D-117')
  })

  it('disables the standalone host-side Tauri build and startup benchmark under D-117', () => {
    const benchmark = readFileSync(join(__dirname, '..', 'scripts', 'tauri-benchmark.ps1'), 'utf8')
    expect(benchmark).toContain('disabled')
    expect(benchmark).toContain('D-117')
    expect(benchmark).not.toContain('Start-Process')
    expect(benchmark).not.toContain('Stop-Process')
    expect(benchmark).not.toContain('npm exec')
    expect(benchmark).not.toContain('cargo')
  })

  it('disables the standalone Windows paused-lock script that invoked npm on the host', () => {
    const script = readFileSync(join(__dirname, '..', 'scripts', 'test-windows-paused-lock.ps1'), 'utf8')
    expect(script).toContain('disabled')
    expect(script).toContain('D-117')
    expect(script).not.toContain('npm run test')
    expect(script).not.toContain('PsSuspend.exe')
    expect(script).not.toContain('Start-Process')
  })
})
