import { createWriteStream } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { SemanticFactStore } from '../src/bundles/memory/semantic-store.js'
import type { SemanticFact } from '../src/bundles/memory/types.js'

if (process.env.CI !== 'true') throw new Error('semantic page baseline is CI-only')

const FACTS = 100_000
const CHURN_CYCLES = 5
const DELETIONS = FACTS * CHURN_CYCLES + 1
const REINSERTIONS = DELETIONS
const SAMPLES = 3
const PAGE_SIZE = 50
const CURSORS = [49_999, 89_999, 99_899]

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] ?? 0
}

function stats(values: number[]) {
  return {
    p50: Number(percentile(values, 0.5).toFixed(3)),
    p95: Number(percentile(values, 0.95).toFixed(3)),
    samples: values.length,
  }
}

function fact(id: number, revision = 0): SemanticFact {
  const key = String(id).padStart(6, '0')
  return {
    tier: 'semantic',
    id: `fact-${key}`,
    text: `architecture fact ${key} revision ${revision}`,
    why: `deterministic large-store pagination fixture ${key}`,
    ts: '2026-01-01T00:00:00.000Z',
    ...(revision ? { updatedTs: '2026-01-02T00:00:00.000Z' } : {}),
  }
}

async function runSample(root: string, sample: number) {
  const dir = join(root, `sample-${sample}`)
  await mkdir(dir, { recursive: true })
  const sourcePath = join(dir, 'semantic.events.jsonl')
  async function* eventLines(): AsyncGenerator<string> {
    for (let id = 0; id < FACTS; id++) yield JSON.stringify({ op: 'put', fact: fact(id) }) + '\n'
    for (let cycle = 1; cycle <= CHURN_CYCLES; cycle++) {
      for (let id = 0; id < FACTS; id++) yield JSON.stringify({ op: 'delete', id: fact(id).id }) + '\n'
      for (let id = 0; id < FACTS; id++) yield JSON.stringify({ op: 'put', fact: fact(id, cycle) }) + '\n'
    }
    // One final delete/reinsert proves insertion order moves a changed fact to the tail.
    yield JSON.stringify({ op: 'delete', id: fact(0).id }) + '\n'
    yield JSON.stringify({ op: 'put', fact: fact(0, CHURN_CYCLES + 1) }) + '\n'
  }
  await pipeline(Readable.from(eventLines()), createWriteStream(sourcePath, { encoding: 'utf8', mode: 0o600 }))
  const sourceBytes = (await stat(join(dir, 'semantic.events.jsonl'))).size
  const store = new SemanticFactStore(dir)
  const baselineMemory = process.memoryUsage()
  const peakMemory = {
    rss: baselineMemory.rss,
    heapUsed: baselineMemory.heapUsed,
    external: baselineMemory.external,
    arrayBuffers: baselineMemory.arrayBuffers,
  }
  const observeMemory = () => {
    const current = process.memoryUsage()
    peakMemory.rss = Math.max(peakMemory.rss, current.rss)
    peakMemory.heapUsed = Math.max(peakMemory.heapUsed, current.heapUsed)
    peakMemory.external = Math.max(peakMemory.external, current.external)
    peakMemory.arrayBuffers = Math.max(peakMemory.arrayBuffers, current.arrayBuffers)
  }
  const monitor = setInterval(observeMemory, 5)
  try {
    const buildStarted = performance.now()
    const last = await store.get(fact(FACTS - 1).id)
    const indexBuildMs = performance.now() - buildStarted
    if (!last) throw new Error('index build failed to recover the final semantic fact')
    const revision = await store.revision()
    const liveCount = await store.count()
    if (liveCount !== FACTS) throw new Error(`expected ${FACTS} live facts, got ${liveCount}`)

    const pageResults: Record<string, { timings: number[]; firstId: string; lastId: string }> = {}
    for (const cursor of CURSORS) {
      const cursorId = fact(cursor).id
      const timings: number[] = []
      let firstId = ''
      let lastId = ''
      for (let repeat = 0; repeat < 5; repeat++) {
        const started = performance.now()
        const page = await store.page(cursorId, PAGE_SIZE, revision)
        timings.push(performance.now() - started)
        firstId ||= page.items[0]?.id ?? ''
        lastId = page.items.at(-1)?.id ?? ''
        if (page.items.length !== PAGE_SIZE) throw new Error(`cursor ${cursorId}: expected ${PAGE_SIZE} rows, got ${page.items.length}`)
      }
      pageResults[String(cursor)] = { timings, firstId, lastId }
    }
    const tail = await store.page(fact(FACTS - 1).id, 1, revision)
    if (tail.items[0]?.id !== fact(0, CHURN_CYCLES + 1).id) throw new Error('deleted-and-reinserted fact was not moved to the end')

    return {
      sample,
      eventsWritten: FACTS + DELETIONS + REINSERTIONS,
      factsWritten: FACTS + REINSERTIONS,
      factsDeleted: DELETIONS,
      liveFacts: liveCount,
      sourceBytes,
      indexBytes: (await stat(join(dir, 'semantic.index.jsonl'))).size,
      indexBuildMs: Number(indexBuildMs.toFixed(3)),
      pageResults: Object.fromEntries(Object.entries(pageResults).map(([cursor, value]) => [cursor, {
        ...stats(value.timings),
        timings: value.timings,
        firstId: value.firstId,
        lastId: value.lastId,
      }])),
      baselineMemoryBytes: baselineMemory,
      peakMemoryBytes: peakMemory,
      peakMemoryDeltaBytes: {
        rss: Math.max(0, peakMemory.rss - baselineMemory.rss),
        heapUsed: Math.max(0, peakMemory.heapUsed - baselineMemory.heapUsed),
        external: Math.max(0, peakMemory.external - baselineMemory.external),
        arrayBuffers: Math.max(0, peakMemory.arrayBuffers - baselineMemory.arrayBuffers),
      },
    }
  } finally {
    clearInterval(monitor)
  }
}

const root = await mkdtemp(join(tmpdir(), 'harness-semantic-page-baseline-'))
type SampleResult = Awaited<ReturnType<typeof runSample>>
try {
  const samples: SampleResult[] = []
  for (let sample = 0; sample < SAMPLES; sample++) samples.push(await runSample(root, sample))
  const pageStats = Object.fromEntries(CURSORS.map((cursor) => {
    const values = samples.flatMap((sample) => {
      const entry = sample.pageResults[String(cursor)] as { timings: number[] }
      return entry.timings
    })
    return [String(cursor), stats(values)]
  }))
  const report = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpus: (await import('node:os')).cpus().length,
    },
    workload: {
      eventsWritten: FACTS + DELETIONS + REINSERTIONS,
      factsWritten: FACTS + REINSERTIONS,
      deletes: DELETIONS,
      reinsertions: REINSERTIONS,
      liveFacts: FACTS,
      activeFactTarget: FACTS,
      churnCycles: CHURN_CYCLES,
      pageSize: PAGE_SIZE,
      cursorPositions: CURSORS,
      tailCursorPosition: FACTS - 1,
      samples: SAMPLES,
      warmPageRepeatsPerCursorPerSample: 5,
      memory: 'process RSS, V8 heapUsed, external and arrayBuffers sampled every 5 ms during index build and warm page reads; process-wide and may miss short-lived peaks',
      timing: 'index build includes sidecar rebuild on a prewritten event log; warm page timings exclude fixture creation and index build',
    },
    results: {
      indexBuildMs: stats(samples.map((sample) => sample.indexBuildMs)),
      peakMemoryDeltaBytes: {
        rss: stats(samples.map((sample) => sample.peakMemoryDeltaBytes.rss)),
        heapUsed: stats(samples.map((sample) => sample.peakMemoryDeltaBytes.heapUsed)),
        external: stats(samples.map((sample) => sample.peakMemoryDeltaBytes.external)),
        arrayBuffers: stats(samples.map((sample) => sample.peakMemoryDeltaBytes.arrayBuffers)),
      },
      warmPageMsByCursor: pageStats,
      sourceBytes: samples.map((sample) => sample.sourceBytes),
      indexBytes: samples.map((sample) => sample.indexBytes),
      samples,
    },
    interpretation: 'This measures persistent semantic index rebuild and indexed warm keyset pages on a 1.1m-event store with 100k live facts after five full delete/reinsert cycles plus a final single-fact reinsertion. Warm pages use a cursor near the beginning, middle, and end. RSS is process-wide and sampled; three samples are not a stable tail estimate. It does not measure embedding quality or claim constant-memory identity indexing.',
  }
  const output = JSON.stringify(report, null, 2)
  console.log(output)
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFile } = await import('node:fs/promises')
    await appendFile(process.env.GITHUB_STEP_SUMMARY, ['', '## Semantic keyset page baseline', '', '```json', output, '```', ''].join('\n'))
  }
} finally {
  await rm(root, { recursive: true, force: true })
}
