import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { fork, type ChildProcess } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { Context } from 'cordis'
import { EgressPolicy } from '../src/bundles/egress/index.js'
import { Embeddings, HashingEmbeddingProvider } from '../src/bundles/embeddings/index.js'
import { LanceVectorStore } from '../src/bundles/vectorstore-lancedb/index.js'
import { MemorySemantic, type SemanticFact } from '../src/bundles/memory/index.js'
import { SemanticFactStore } from '../src/bundles/memory/semantic-store.js'

const SAMPLES = 3
const WORKER = process.env.HARNESS_SEMANTIC_REINDEX_WORKER === '1'
if (process.env.CI !== 'true') throw new Error('semantic reindex baseline is CI-only')
const FACTS = 100_000
const EMBEDDING_BATCH_SIZE = 64
const REINDEX_BATCH_SIZE = 256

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

async function fileBytes(path: string): Promise<number> {
  try { return (await stat(path)).size }
  catch (error: any) { if (error?.code === 'ENOENT') return 0; throw error }
}

function makeFacts(): SemanticFact[] {
  const ts = '2026-11-14T00:00:00.000Z'
  return Array.from({ length: FACTS }, (_, i) => ({
    tier: 'semantic' as const,
    id: `semantic-benchmark-${String(i).padStart(5, '0')}`,
    text: `Architecture fact ${i}: module ${i % 37} owns durable state and validates operation ${i % 113} before committing record ${i}.`,
    why: 'Generated benchmark fixture for measuring semantic reindex resource use.',
    tags: [`module-${i % 37}`, `operation-${i % 113}`],
    ts,
  }))
}

async function runSample(root: string, sample: number) {
  const dataDir = join(root, `facts-${sample}`)
  const dbDir = join(root, `vectors-${sample}`)
  await mkdir(dataDir, { recursive: true })
  await writeFile(join(dataDir, 'semantic.json'), JSON.stringify(makeFacts()), { encoding: 'utf8', mode: 0o600 })

  const ctx = new Context()
  const fibers: Array<{ dispose(): Promise<unknown> | unknown }> = []
  const batchSizes: number[] = []
  const vectorUpsertBatchSizes: number[] = []
  const inner = new HashingEmbeddingProvider({ dimensions: 64 })
  let peakRss = process.memoryUsage().rss
  const rssBefore = peakRss
  type StageFrame = {
    name: string
    startRss: number
    startHeapUsed: number
    startExternal: number
    startArrayBuffers: number
  }
  const initialMemory = process.memoryUsage()
  const stageStack: StageFrame[] = [{
    name: 'setup',
    startRss: rssBefore,
    startHeapUsed: initialMemory.heapUsed,
    startExternal: initialMemory.external,
    startArrayBuffers: initialMemory.arrayBuffers,
  }]
  const stageStartRssBytes: Record<string, number> = { setup: rssBefore }
  const stageStartHeapUsedBytes: Record<string, number> = { setup: initialMemory.heapUsed }
  const stageStartExternalBytes: Record<string, number> = { setup: initialMemory.external }
  const stageStartArrayBuffersBytes: Record<string, number> = { setup: initialMemory.arrayBuffers }
  const stagePeakRssBytes: Record<string, number> = {}
  const stagePeakRssDeltaBytes: Record<string, number> = {}
  const stagePeakHeapUsedBytes: Record<string, number> = {}
  const stagePeakHeapUsedDeltaBytes: Record<string, number> = {}
  const stagePeakExternalBytes: Record<string, number> = {}
  const stagePeakExternalDeltaBytes: Record<string, number> = {}
  const stagePeakArrayBuffersBytes: Record<string, number> = {}
  const stagePeakArrayBuffersDeltaBytes: Record<string, number> = {}
  // Repeated-stage peak deltas above are per invocation. These totals expose
  // cumulative positive/negative RSS changes across all invocations of a stage.
  const stageInvocationCount: Record<string, number> = {}
  const stageEndRssBytes: Record<string, number> = {}
  const stageNetRssChangeBytes: Record<string, number> = {}
  const stagePositiveRssGrowthBytes: Record<string, number> = {}
  const stageNetHeapUsedChangeBytes: Record<string, number> = {}
  const stagePositiveHeapUsedGrowthBytes: Record<string, number> = {}
  const stageNetExternalChangeBytes: Record<string, number> = {}
  const stagePositiveExternalGrowthBytes: Record<string, number> = {}
  const stageNetArrayBuffersChangeBytes: Record<string, number> = {}
  const stagePositiveArrayBuffersGrowthBytes: Record<string, number> = {}
  const originalStoreMethods = new Map<string, (...args: any[]) => any>()
  const observe = () => {
    const usage = process.memoryUsage()
    peakRss = Math.max(peakRss, usage.rss)
    for (const stage of stageStack) {
      stagePeakRssBytes[stage.name] = Math.max(stagePeakRssBytes[stage.name] ?? 0, usage.rss)
      stagePeakRssDeltaBytes[stage.name] = Math.max(stagePeakRssDeltaBytes[stage.name] ?? 0, Math.max(0, usage.rss - stage.startRss))
      stagePeakHeapUsedBytes[stage.name] = Math.max(stagePeakHeapUsedBytes[stage.name] ?? 0, usage.heapUsed)
      stagePeakHeapUsedDeltaBytes[stage.name] = Math.max(stagePeakHeapUsedDeltaBytes[stage.name] ?? 0, Math.max(0, usage.heapUsed - stage.startHeapUsed))
      stagePeakExternalBytes[stage.name] = Math.max(stagePeakExternalBytes[stage.name] ?? 0, usage.external)
      stagePeakExternalDeltaBytes[stage.name] = Math.max(stagePeakExternalDeltaBytes[stage.name] ?? 0, Math.max(0, usage.external - stage.startExternal))
      stagePeakArrayBuffersBytes[stage.name] = Math.max(stagePeakArrayBuffersBytes[stage.name] ?? 0, usage.arrayBuffers)
      stagePeakArrayBuffersDeltaBytes[stage.name] = Math.max(stagePeakArrayBuffersDeltaBytes[stage.name] ?? 0, Math.max(0, usage.arrayBuffers - stage.startArrayBuffers))
    }
    return usage
  }
  const startStage = (name: string) => {
    const usage = process.memoryUsage()
    stageStartRssBytes[name] ??= usage.rss
    stageStartHeapUsedBytes[name] ??= usage.heapUsed
    stageStartExternalBytes[name] ??= usage.external
    stageStartArrayBuffersBytes[name] ??= usage.arrayBuffers
    stageStack.push({
      name,
      startRss: usage.rss,
      startHeapUsed: usage.heapUsed,
      startExternal: usage.external,
      startArrayBuffers: usage.arrayBuffers,
    })
    observe()
  }
  const endStage = () => {
    if (stageStack.length === 0) throw new Error('semantic benchmark: stage stack underflow')
    const usage = observe()
    const stage = stageStack[stageStack.length - 1]!
    const rssDelta = usage.rss - stage.startRss
    const heapDelta = usage.heapUsed - stage.startHeapUsed
    const externalDelta = usage.external - stage.startExternal
    const arrayBuffersDelta = usage.arrayBuffers - stage.startArrayBuffers
    stageInvocationCount[stage.name] = (stageInvocationCount[stage.name] ?? 0) + 1
    stageEndRssBytes[stage.name] = usage.rss
    stageNetRssChangeBytes[stage.name] = (stageNetRssChangeBytes[stage.name] ?? 0) + rssDelta
    stagePositiveRssGrowthBytes[stage.name] = (stagePositiveRssGrowthBytes[stage.name] ?? 0) + Math.max(0, rssDelta)
    stageNetHeapUsedChangeBytes[stage.name] = (stageNetHeapUsedChangeBytes[stage.name] ?? 0) + heapDelta
    stagePositiveHeapUsedGrowthBytes[stage.name] = (stagePositiveHeapUsedGrowthBytes[stage.name] ?? 0) + Math.max(0, heapDelta)
    stageNetExternalChangeBytes[stage.name] = (stageNetExternalChangeBytes[stage.name] ?? 0) + externalDelta
    stagePositiveExternalGrowthBytes[stage.name] = (stagePositiveExternalGrowthBytes[stage.name] ?? 0) + Math.max(0, externalDelta)
    stageNetArrayBuffersChangeBytes[stage.name] = (stageNetArrayBuffersChangeBytes[stage.name] ?? 0) + arrayBuffersDelta
    stagePositiveArrayBuffersGrowthBytes[stage.name] = (stagePositiveArrayBuffersGrowthBytes[stage.name] ?? 0) + Math.max(0, arrayBuffersDelta)
    stageStack.pop()
  }
  const withStage = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    startStage(name)
    try { return await fn() }
    finally { endStage() }
  }
  const monitor = setInterval(observe, 5)
  try {
    fibers.push(await ctx.plugin(EgressPolicy, { projectId: 'semantic-benchmark' }))
    fibers.push(await ctx.plugin(Embeddings, { maxBatchSize: EMBEDDING_BATCH_SIZE }))
    ctx.embeddings.register({
      name: inner.name,
      model: inner.model,
      egress: inner.egress,
      embed: async (texts) => {
        batchSizes.push(texts.length)
        return withStage('embedding', () => inner.embed(texts))
      },
    })
    fibers.push(await ctx.plugin(LanceVectorStore, { path: dbDir }))

    const storePrototype = SemanticFactStore.prototype as any
    const wrapStoreMethod = (method: string, stage: string) => {
      const original = storePrototype[method]
      if (typeof original !== 'function') throw new Error(`semantic benchmark: missing store method ${method}`)
      originalStoreMethods.set(method, original)
      storePrototype[method] = function (this: any, ...args: any[]) {
        return withStage(stage, () => original.apply(this, args))
      }
    }
    wrapStoreMethod('migrateLegacy', 'legacy-migration')
    wrapStoreMethod('ensureIndex', 'index-load')
    wrapStoreMethod('rebuildIndex', 'index-rebuild')
    wrapStoreMethod('page', 'source-page')
    fibers.push(await ctx.plugin(MemorySemantic, { path: dataDir, maxFacts: FACTS }))

    const vectorStore = ctx.vectorstore as any
    const originalOpen = vectorStore.open.bind(vectorStore)
    vectorStore.open = async (...args: any[]) => {
      const opened = await originalOpen(...args)
      if (opened.ok) {
        const collection = opened.collection as any
        const originalUpsert = collection.upsert.bind(collection)
        collection.upsert = async (rows: any[]) => {
          vectorUpsertBatchSizes.push(rows.length)
          return withStage('vector-upsert', () => originalUpsert(rows))
        }
      }
      return opened
    }

    await import('@lancedb/lancedb')
    observe()
    endStage()
    startStage('reindex-core')
    const started = performance.now()
    const result = await ctx.memorySemantic.reindex({ reset: true })
    endStage()
    const elapsedMs = performance.now() - started
    if (!result.ok) throw new Error(`semantic reindex failed: ${result.error.kind}: ${result.error.detail}`)
    if (result.indexed !== FACTS) throw new Error(`expected ${FACTS} facts, indexed ${result.indexed}`)
    const maxVectorUpsertBatch = Math.max(0, ...vectorUpsertBatchSizes)
    if (maxVectorUpsertBatch !== REINDEX_BATCH_SIZE) {
      throw new Error(`expected default reindex batch ${REINDEX_BATCH_SIZE}, observed maximum vector upsert batch ${maxVectorUpsertBatch}`)
    }

    startStage('post-reindex-validation')
    const info = ctx.embeddings.info()
    if (!info?.fingerprint || !info.dimensions) throw new Error('embedding fingerprint unavailable after reindex')
    const opened = await ctx.vectorstore.open('memory-semantic', { fingerprint: info.fingerprint, dimensions: info.dimensions, owner: 'memory.semantic' })
    if (!opened.ok) throw new Error(`cannot inspect semantic collection: ${opened.error.kind}: ${opened.error.detail}`)
    const count = await opened.collection.count()
    if (!count.ok || count.count !== FACTS) throw new Error(`expected ${FACTS} vectors, got ${count.ok ? count.count : count.error.detail}`)

    const eventLogBytes = await fileBytes(join(dataDir, 'semantic.events.jsonl'))
    const identityIndexBytes = await fileBytes(join(dataDir, 'semantic.index.jsonl'))
    const indexManifestBytes = await fileBytes(join(dataDir, 'semantic.index.meta.json'))
    const checkpointBytes = await fileBytes(join(dataDir, 'semantic.reindex.checkpoint.json'))
    endStage()
    if (stageStack.length !== 0) throw new Error(`semantic benchmark: ${stageStack.length} stage frame(s) left open`)

    return {
      sample,
      facts: result.indexed,
      vectors: count.count,
      eventLogBytes,
      identityIndexBytes,
      indexManifestBytes,
      checkpointBytes,
      elapsedMs: Number(elapsedMs.toFixed(3)),
      factsPerSecond: Number((result.indexed / (elapsedMs / 1000)).toFixed(1)),
      embeddingRequests: batchSizes.length,
      embeddingBatchSizes: batchSizes,
      vectorUpserts: vectorUpsertBatchSizes.length,
      vectorUpsertBatchSizes,
      rssBeforeBytes: rssBefore,
      peakRssBytes: peakRss,
      peakRssDeltaBytes: Math.max(0, peakRss - rssBefore),
      stageStartRssBytes,
      stageStartHeapUsedBytes,
      stageStartExternalBytes,
      stageStartArrayBuffersBytes,
      stagePeakRssBytes,
      stagePeakRssDeltaBytes,
      stagePeakHeapUsedBytes,
      stagePeakHeapUsedDeltaBytes,
      stagePeakExternalBytes,
      stagePeakExternalDeltaBytes,
      stagePeakArrayBuffersBytes,
      stagePeakArrayBuffersDeltaBytes,
      stageInvocationCount,
      stageEndRssBytes,
      stageNetRssChangeBytes,
      stagePositiveRssGrowthBytes,
      stageNetHeapUsedChangeBytes,
      stagePositiveHeapUsedGrowthBytes,
      stageNetExternalChangeBytes,
      stagePositiveExternalGrowthBytes,
      stageNetArrayBuffersChangeBytes,
      stagePositiveArrayBuffersGrowthBytes,
    }
  } finally {
    clearInterval(monitor)
    for (const [method, original] of originalStoreMethods) {
      ;(SemanticFactStore.prototype as any)[method] = original
    }
    for (const fiber of fibers.reverse()) await fiber.dispose()
  }
}

type SampleResult = Awaited<ReturnType<typeof runSample>>

async function runSampleInFreshProcess(sample: number): Promise<SampleResult> {
  return new Promise((resolve, reject) => {
    const child: ChildProcess = fork(fileURLToPath(import.meta.url), [], {
      execArgv: process.execArgv,
      env: {
        ...process.env,
        HARNESS_SEMANTIC_REINDEX_WORKER: '1',
        HARNESS_SEMANTIC_REINDEX_SAMPLE: String(sample),
      },
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    })
    let settled = false
    const timeout = setTimeout(() => {
      child.kill('SIGKILL')
      finish(new Error(`semantic reindex sample ${sample} timed out after 240 seconds`))
    }, 240_000)
    const finish = (error?: Error, result?: SampleResult) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      if (error) reject(error)
      else if (result) resolve(result)
      else reject(new Error(`semantic reindex sample ${sample} returned no result`))
    }
    child.on('message', (raw: unknown) => {
      if (!raw || typeof raw !== 'object') return
      const message = raw as { type?: unknown; result?: SampleResult; detail?: unknown }
      if (message.type === 'result' && message.result) finish(undefined, message.result)
      else if (message.type === 'error') finish(new Error(String(message.detail ?? 'worker failed')))
    })
    child.once('error', (error) => finish(error))
    child.once('exit', (code, signal) => {
      if (!settled) finish(new Error(`semantic reindex sample ${sample} worker exited (code=${String(code)}, signal=${String(signal)})`))
    })
  })
}

async function workerMain(): Promise<void> {
  const sample = Number(process.env.HARNESS_SEMANTIC_REINDEX_SAMPLE)
  if (!Number.isSafeInteger(sample) || sample < 0 || sample >= SAMPLES || !process.send) {
    throw new Error('semantic reindex worker received an invalid sample index or missing IPC channel')
  }
  const root = await mkdtemp(join(tmpdir(), 'harness-semantic-reindex-sample-'))
  let message: { type: 'result'; result: SampleResult } | { type: 'error'; detail: string }
  try {
    message = { type: 'result', result: await runSample(root, sample) }
  } catch (error) {
    message = { type: 'error', detail: error instanceof Error ? error.message : String(error) }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
  process.send(message, () => process.exit(message.type === 'result' ? 0 : 1))
}

if (WORKER) {
  await workerMain()
} else {
  const samples: SampleResult[] = []
  for (let sample = 0; sample < SAMPLES; sample++) {
    samples.push(await runSampleInFreshProcess(sample))
  }
  const report = {
    schemaVersion: 4,
    generatedAt: new Date().toISOString(),
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      cpus: (await import('node:os')).cpus().length,
    },
    workload: {
      facts: FACTS,
      embeddingBatchSize: EMBEDDING_BATCH_SIZE,
      reindexBatchSize: REINDEX_BATCH_SIZE,
      samples: SAMPLES,
      provider: 'deterministic local hashing embeddings (not a semantic-quality benchmark)',
      timing: 'MemorySemantic.reindex({ reset: true }); fixture generation and LanceDB module loading are outside the timed interval',
      memory: 'each sample runs in a fresh child process; RSS and heap are sampled every 5 ms. Stage start baselines and peak RSS/heap deltas are recorded separately for legacy migration, index loading/rebuild, source paging, embedding, vector upsert, and the reindex core; stage absolute peaks include retained allocations; per-invocation deltas are complemented by cumulative net and positive end-of-invocation changes across repeated stages; RSS sampling can miss short-lived peaks',
      batching: 'MemorySemantic reads indexed fact pages and embeds/upserts one bounded batch at a time. Persistent reindex checkpoints are written after successful idempotent vector upserts and cleared only after a stable source version completes.',
      storage: 'Append-only semantic.events.jsonl is authoritative; semantic.index.jsonl and semantic.index.meta.json are rebuildable projections. semantic.json is retained as a one-time migration backup.',
    },
    results: {
      elapsedMs: stats(samples.map((s) => s.elapsedMs)),
      factsPerSecond: stats(samples.map((s) => s.factsPerSecond)),
      peakRssDeltaBytes: stats(samples.map((s) => s.peakRssDeltaBytes)),
      embeddingRequests: samples.map((s) => s.embeddingRequests),
      embeddingBatchSizes: samples.map((s) => s.embeddingBatchSizes),
      vectorUpserts: samples.map((s) => s.vectorUpserts),
      indexedFacts: samples.map((s) => s.facts),
      indexedVectors: samples.map((s) => s.vectors),
      eventLogBytes: stats(samples.map((s) => s.eventLogBytes)),
      identityIndexBytes: stats(samples.map((s) => s.identityIndexBytes)),
      indexManifestBytes: stats(samples.map((s) => s.indexManifestBytes)),
      checkpointBytesAfterCompletion: samples.map((s) => s.checkpointBytes),
      samples,
    },
    interpretation: 'Each sample runs in a fresh process, reducing cross-sample RSS carryover. Stage start baselines and stage delta peaks distinguish one-time legacy migration/index construction from source-page reads, embedding and vector upserts. Stage absolute peaks are process-wide. Per-invocation deltas compare each invocation against its own start baseline; cumulative net and positive end-of-invocation changes expose retained growth across repeated stage calls but remain affected by GC, allocator retention, and unrelated concurrent runtime activity. RSS, V8 heap, external memory, and ArrayBuffer usage are tracked separately. The benchmark explicitly configures the 100,000-fact quota. Batches and durable restart checkpoints remain unchanged. Event history is append-only and retained; the ID/text projection is rebuildable. Sampling can miss short-lived peaks. The active searchable-fact quota is separate from durable event-history retention.'
  }
  const output = JSON.stringify(report, null, 2)
  console.log(output)
  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFile } = await import('node:fs/promises')
    await appendFile(process.env.GITHUB_STEP_SUMMARY, ['', '## Semantic reindex baseline', '', '```json', output, '```', ''].join('\n'))
  }
}
