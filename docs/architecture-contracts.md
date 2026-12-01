# Architecture contracts and migration safety

Status: Phase 2 shared SQLite coordination is implemented through PR #140. Phase 3 performance evidence, including the 100k semantic-page benchmark, is recorded below; PR #158 adds passing independent-process semantic writer/deletion, cursor invalidation, and sidecar-rebuild tests. PR #161 adds passing recovery evidence for interruption after durable event append but before index/manifest update. PR #180 compacts the rebuildable semantic sidecar to active facts after recovery and when its historical entries exceed a bounded size ratio; the authoritative append-only event log remains untouched. Phase 3 remains open for interruption during the source append itself, further cross-process session-log/cache evidence and full audit closeout. PR #163 adds `SQLiteWorkspaceStore` for durable task-scoped session metadata and capability grants, including fencing-aware adoption and revocation. PR #165 adds `WorkspaceRuntime`, wiring the lease and session stores for fenced create/execute/close, scoped capability checks, bounded command execution, and fail-closed cleanup. PR #175 adds VercelWorkspaceSessionProvider for persistent task-scoped sandboxes, project egress gating, deny-all networking, dedicated unprivileged Linux users, durable scope-tag checks, SQLite capability/fence checks before execution, bounded and secret-redacted output, and a required snapshot after initialization and every command. This is fake-client-tested session lifecycle, not live Vercel acceptance. PR #203 adds provider-validated recovery/adoption after lease expiry, including restart-safe idempotent retries and old-capability revocation. This is fake-client-tested; live Vercel recovery acceptance and safe cleanup without egress consent remain open. The transfer contract now defines bounded chunk streams, per-file and total limits, capability/fence scope, separate metadata and byte reads, digest verification obligations, and an all-or-nothing governed apply result. This remains a type-level boundary for transfer: VercelWorkspaceSessionProvider does not implement WorkspaceTransferProvider, and no file bytes are transferred or applied yet. PR #169 adds local manifest and stream validators, including rejection of known secret paths and Harness/Git/dependency internals, but not a remote provider. The SQLite implementation uses sql.js WebAssembly and an existing cross-process file lock; each write reloads/exports the database, so it is intended for bounded coordination metadata, not large durable-history or vector datasets.

### Workspace recovery and fencing

PR #203 adds `WorkspaceRuntime.recover` and provider-side Vercel recovery. Recovery is blocked while the previous lease remains current. After expiry, the runtime acquires a higher fencing token with a deterministic idempotency key; the provider checks the exact durable session record and remote sandbox identity before resume, restores deny-all networking, rotates owner/lease/fence tags, verifies the tags, and snapshots. Only then does SQLite adopt the new owner and revoke prior capabilities.

New remote tags use an immutable digest of workspace/project/task/session identity plus separate owner, lease, and fence tags. Version-one tags remain accepted for existing sessions and are upgraded during recovery. If the process stops after remote tag rotation but before SQLite adoption, retrying with the same request reuses the same lease and fence; after that lease expires, the next owner can advance the fence again. Tests use the fake Vercel client and SQLite stores. They do not establish live Vercel behavior or egress acceptance.

### Durable workspace snapshot metadata

The workspace SQLite migration adds `workspace_snapshots`, keyed by workspace and provider snapshot ID. `SQLiteWorkspaceSnapshotStore` persists the exact validated Harness manifest, its serialized-record checksum, provider snapshot ID, and creating owner/lease/fence. Save and delete operations recheck the current ready/transferring session and active lease in the same SQLite transaction. Replaying the same snapshot ID with the same manifest and fence is idempotent; reusing it with different metadata is rejected. Reads verify both the stored JSON checksum and the canonical manifest payload digest. This stores metadata only; remote snapshot creation, bounded file reads, restore/upload, and atomic apply remain separate provider work.

### Workspace transfer validator bounds

The local transfer validators enforce hard ceilings independent of caller configuration: 50,000 files, 100,000 manifest entries, 64 MiB per file, 512 MiB aggregate content, and 1 MiB per chunk. Manifest and streamed-file path-collision checks use sorted-path ancestor checks rather than pairwise scans, avoiding quadratic work at the maximum entry count. These checks validate metadata and streams; they do not replace provider-side no-follow filesystem enumeration or atomic result application.



### Fresh-process semantic reindex memory benchmark

CI run #1528 (workflow run ID `46573022719`), PR #209 merge ref `10175a08fa71cefaa90687f29a5dd9e7a1a64d62`, Ubuntu 26.04 x64, Node v22.12.0, 4 CPUs. Three 100,000-fact reindex samples each ran in a separate child process. Fixture generation and LanceDB module loading were outside the timed interval; RSS sampling ran every 5 ms during setup and reindex.

| Sample | Elapsed | Throughput | RSS before | Peak RSS | RSS delta |
|---:|---:|---:|---:|---:|---:|
| 0 | 125,849.593 ms | 794.6 facts/s | 256,540,672 B | 1,152,012,288 B | 895,471,616 B |
| 1 | 126,587.027 ms | 790.0 facts/s | 251,355,136 B | 1,156,845,568 B | 905,490,432 B |
| 2 | 126,685.025 ms | 789.4 facts/s | 258,228,224 B | 1,162,371,072 B | 904,142,848 B |

Across three samples, elapsed p50/p95 was 126,587.027/126,685.025 ms, throughput p50/p95 was 790.0/794.6 facts/s, and sampled RSS-delta p50/p95 was 904,142,848/905,490,432 bytes. Each sample indexed 100,000 facts and vectors through 1,563 embedding requests and 1,563 vector upserts, each with a maximum batch size of 64.

Fresh processes remove the prior cross-sample retained-RSS baseline effect: all three began near 240-246 MiB and independently peaked near 1.07-1.08 GiB. This is repeatable high peak memory, not evidence of a leak. The 5 ms RSS sampler can miss short-lived peaks, and three samples do not establish a stable tail percentile. Loop 3 remains open for allocation attribution and reduction, semantic metadata-scan analysis, concurrent-reader stress, and crash/restart evidence.

#### Independent repeat: CI run #1548

Ubuntu 26.04 x64, Node v22.12.0, 4 CPUs. The same three-sample, 100,000-fact workload ran in fresh child processes. All samples indexed 100,000 facts and vectors, with 1,563 embedding requests and 1,563 vector upserts per sample, capped at 64 items.

| Sample | Elapsed | Throughput | RSS before | Peak RSS | RSS delta |
|---:|---:|---:|---:|---:|---:|
| 0 | 70,271.322 ms | 1,423.1 facts/s | 252,174,336 B | 1,152,126,976 B | 899,952,640 B |
| 1 | 71,394.546 ms | 1,400.7 facts/s | 252,469,248 B | 1,152,344,064 B | 899,874,816 B |
| 2 | 71,591.525 ms | 1,396.8 facts/s | 260,653,056 B | 1,182,289,920 B | 921,636,864 B |

Elapsed p50/p95 was 71,394.546/71,591.525 ms, throughput p50/p95 was 1,400.7/1,423.1 facts/s, and sampled RSS-delta p50/p95 was 899,952,640/921,636,864 bytes. The event log was 34,229,020 bytes, identity index 18,920,862 bytes, manifest 58 bytes, and checkpoint 0 bytes after completion.

This independent CI run reproduces the roughly 900 MB RSS increase from run #1528. Runtime varied substantially between runs (about 71 seconds here versus about 126 seconds in #1528), while the memory peak remained similar. Do not infer a speed improvement from the cross-run difference. Both runs used three samples; p95 is the maximum observation, and 5 ms RSS sampling can miss short-lived peaks. The high peak is repeatable, not proof of a leak or constant-memory behavior. Allocation attribution and reduction remain open.
 

#### Reindex batch-size comparison: CI runs #1581 and #1603

The comparison below uses the same 100,000-fact fixture, fresh-process sampling, Ubuntu x64 / Node 22.12.0, real LanceDB, and deterministic 64-dimensional hashing embeddings. Run #1581 is the 64-row baseline; run #1603 is the 256-row `MemorySemantic.reindexBatchSize` experiment. Both runs passed all mandatory CI jobs.

| Measurement | 64-row baseline, #1581 | 256-row experiment, #1603 | Change |
|---|---:|---:|---:|
| Reindex elapsed p50 | 128.245 s | 34.056 s | 73.4% lower |
| Reindex elapsed p95 | 128.626 s | 34.972 s | 72.8% lower |
| Sampled RSS delta p50 | 902,221,824 B | 193,249,280 B | 78.6% lower |
| Sampled RSS delta p95 | 904,548,352 B | 194,736,128 B | 78.5% lower |
| Vector upsert calls per sample | 1,563 | 391 | 75.0% fewer |
| Embedding requests per sample | 1,563 | 1,563 | unchanged |

This is an **end-to-end reindex batch-size comparison**, not an isolated vector-upsert experiment. Raising `reindexBatchSize` changes the number of facts read per page and sent to each vector upsert, as well as page, lock, and checkpoint frequency. The Embeddings service continues to split the input into requests of at most 64 texts; the measured 256-row configuration still made 1,563 embedding requests. All three 256-row samples indexed 100,000 facts and 100,000 vectors, with a maximum vector upsert of 256 rows and no checkpoint left after completion.

The result supports the 256 default for this workload, but it does not identify which part of the combined change accounts for the improvement. It also does not prove constant-memory behavior, a production workload guarantee, or the absence of allocator/native-library retention. Three-sample p95 is the maximum sample, and the 5 ms RSS sampler can miss short-lived peaks. Keep source-page allocation analysis, concurrent-reader stress, crash/restart tests, and post-close/reopen native-memory investigation open.


### Large-file retrieval memory benchmark

`scripts/architecture-retrieval-memory-baseline.ts` exercises the real lexical `RetrievalRank.search` path against one 12 MiB text file containing 196,608 fixed-width lines and a single matching line. It uses the configured 16 MiB per-file, 200,000-line, 5,000-chunk, and 5,000-candidate limits, then reports five-sample p50/p95 latency and sampled deltas for process RSS, V8 heap, external memory, and array buffers. The architecture CI job runs it through `npm run bench:architecture` and publishes the raw JSON to the job summary. Sampling every 1 ms is observational, process-wide, and can miss short-lived allocation peaks; the workload is lexical-only and does not establish semantic-vector or concurrent-search memory bounds.

#### Captured CI baseline: run #45073561842

Ubuntu 26.04 x64, Node v22.12.0, 4 CPUs. Five searches ran in one process. Each search found one file, prepared 4,916 chunks, and returned 10 hits.

| Measurement | p50 | p95 |
|---|---:|---:|
| End-to-end retrieval latency | 330.279 ms | 365.265 ms |
| Sampled RSS delta | 27,410,432 bytes | 78,688,256 bytes |
| Sampled V8 heapUsed delta | 45,273,704 bytes | 60,292,040 bytes |
| Sampled external-memory delta | 113,799 bytes | 113,839 bytes |
| Sampled ArrayBuffer delta | 113,799 bytes | 113,799 bytes |

With five samples, the reported p95 is the maximum observation, not a stable tail estimate. Because all samples share one process, prior allocations and garbage collection affect later baselines. Treat these as an initial reproducible CI baseline, not a peak-memory guarantee.

## Scope and constraints

- SQLite is the first selected transactional backend, behind domain interfaces.
- The approved sandbox direction is capability-based task sessions added beside the existing one-shot provider contract.
- Durable append-only history is separate from bounded searchable memory.
- Existing public APIs, providers, and persisted formats remain compatible during migration.
- D-110, D-117, and D-118 remain binding. No host fallback, Docker/WSL/Crabbox work, implicit provider selection, or coding-profile `run_command` exposure is allowed.
- The four D-119 owner decisions are approved and binding: multi-process/single-host operation on supported local filesystems, one SQLite database per project, no automatic durable-history deletion, and crash resume only after lease expiry, explicit ownership acquisition, and provider-validated recovery.

## Domain boundaries

| Contract | Owns | Required invariant |
|---|---|---|
| `BudgetReservationStore` | Request/token/byte/operation reservations | Check committed usage plus live reservations atomically. Settle/release idempotently. |
| `RateLimitStore` | Sliding-window attempts and concurrency permits | Window accounting and permit acquisition are one transaction. Expired permits are reclaimed safely. |
| `LeaseStore` | Ownership of shared resources | Every ownership change increments a fencing token. Stale owners cannot renew, release, or commit. |
| `DurableHistoryStore` | Append-only project/partition events | Sequence allocation and append are atomic. Duplicate idempotency keys do not create duplicate events. Reads are cursor-paged. |
| `SearchableMemoryStore` | Episodes, facts, summaries and other projections | Bounded query results. Rebuildable from durable sources. Deletion never silently mutates durable history. |
| `ReindexCheckpointStore` | Reindex progress | Checkpoints bind source cursor and embedding fingerprint. Resume cannot mix incompatible embeddings. |
| `WorkspaceSessionProvider` | Task-scoped remote workspace lifecycle | Capabilities bind project/task/session/workspace, operations, path prefixes and expiry. Revocation and close are explicit. |
| `WorkspaceTransferProvider` | Snapshot upload and bounded change collection | Manifest is deterministic; paths, symlinks, secrets, counts and bytes are validated before transfer. Collected changes are not applied automatically. |
| `MigrationCoordinator` | Schema migration ledger and execution | Plan is read-only; each migration and ledger update are atomic; checksum drift fails closed. |

## Transaction and concurrency rules

1. A domain operation with an idempotency key must return the prior result for the same key and same payload. The same key with a different payload is a conflict.
2. Budget reservations, rate-limit permits, and lease ownership changes must be serialized by the backend. A read-then-write sequence outside one transaction is not valid.
3. Lease renewal and mutation require the current owner and fencing token. A process that resumes after lease expiry must not be able to commit stale work.
4. TTL cleanup is bounded and safe to repeat. Expired reservations and permits cannot count as live capacity.
5. No cross-domain operation may pretend to be one atomic transaction unless all participating records share the same transaction boundary. Otherwise use an explicit state machine and compensating/recovery steps.

## Durable history and searchable memory

- Durable events are append-only and partitioned by project and logical stream.
- Sequence assignment and append commit together.
- Reads require a finite page limit and stable cursor/sequence ordering.
- Searchable memory is a projection. It may be rebuilt, compacted, or pruned independently.
- Retention/deletion of durable history requires a separately approved policy, an auditable actor/reason, and a versioned policy identifier.
- Reindex checkpoints include source position and embedding fingerprint. A changed embedding model starts a new index generation or an explicitly approved migration; it must not silently mix vectors.

## Workspace capability and transfer rules

- A workspace session is scoped to one project, task and session.
- Capability tokens are opaque bearer secrets. Persist only a verifier/hash where persistence is needed; never log token material.
- Capabilities have explicit operations, canonical relative path prefixes, expiry and revocation.
- Every operation validates capability scope at the provider boundary. Caller-side checks alone are insufficient.
- Workspace transfer uses a deterministic manifest with file count and byte limits, hashes, normalized paths, and explicit exclusions.
- Symlinks, traversal, credential stores, sockets, and secret-bearing paths are rejected or excluded before upload.
- Change collection returns a bounded manifest and content hashes. It does not directly modify the user's project. Conflict detection, policy approval and the existing governed write path decide whether changes may be applied.
- Cleanup failure is observable and leaves the session in an uncertain/failure state. It must not be reported as successfully closed.

## Compatibility and migration rules

1. Introduce new contracts and adapters without changing existing interfaces.
2. Keep the one-shot `SandboxProvider` API operational. Do not emulate persistence by creating a new sandbox for each command and calling it a session.
3. Read existing persisted formats during migration. Do not rewrite them in place until backup, rollback, and recovery have been tested.
4. Avoid dual writes. If an unavoidable transition requires them, define one authoritative source, replay order, idempotency key, divergence detection, and a bounded reconciliation procedure first.
5. Migrations are ordered, checksummed and versioned. Unknown versions or checksum drift stop startup rather than guessing.
6. A migration plan is inspectable and read-only. Backups are verified before destructive or format-changing steps.
7. Rollback is supported only where the migration declares it safe. Otherwise recovery is forward-only from a verified backup.
8. Each rollout has a feature gate and a rollback trigger. Do not remove the old adapter until production evidence and compatibility tests pass.

## Migration sequence

| Step | Change | Compatibility strategy | Exit evidence |
|---|---|---|---|
| 1 | Add backend-neutral contracts | Type-only additions; no runtime wiring | Typecheck and contract review |
| 2 | Add SQLite schema ledger and transaction layer | PR #128 merged the file-backed transaction/migration foundation; existing JSON/file stores remain authoritative until domain stores are integrated | Migration, checksum drift, rollback, symlink, and independent-process transaction tests |
| 3 | Move budget reservations | PR #130 integrates shared session/day hard reservations into `BudgetGate`/`LLMService`; task scope and legacy `statePath` migration remain open | Independent-process oversubscription, settlement, expiry, and compatibility tests |
| 4 | Move rate limits and leases | Preserve public limiter/provider facades through adapters | Race, expiry, fencing and crash-recovery tests |
| 5 | Optimize durable history and episodic memory | Read old formats; build indexes as rebuildable sidecars | 100k-event append/query and torn-tail tests |
| 6 | Bound searchable memory and reindex | Durable source retained; versioned projection generations | Paging, quota, interruption and resume tests |
| 7 | Add workspace sessions and transfer | Optional capability interface beside one-shot API | Isolation, revocation, path, transfer and cleanup tests |
| 8 | Enforce streaming output caps | Preserve existing result shape and truncation semantics | Bounded peak-buffer tests and provider contract suite |

## Failure and recovery matrix

| Failure point | Required behavior |
|---|---|
| Process dies before transaction commit | Transaction rolls back; retry with same idempotency key is safe. |
| Process dies after commit but before response | Retry returns the committed result, not a second reservation/event/lease. |
| Lease expires while old owner is paused | New owner receives a higher fencing token; old owner cannot commit. |
| SQLite reports busy/locked | Bounded retry with jitter and cancellation; then a typed failure. Never spin forever or silently fall back to files. |
| Database is corrupt or migration checksum differs | Fail closed; preserve the original file; require verified restore or explicit repair. |
| Memory index is incomplete | Rebuild from durable history using a checkpoint; do not claim the projection is current. |
| Workspace create is cancelled while provider creation is pending | Await creation outcome; if a workspace appears, attempt confirmed cleanup and surface cleanup failure. |
| Snapshot upload or result collection is interrupted | Keep an explicit incomplete state; retry idempotently from manifest/hash checkpoints. |
| Result conflicts with local changes | Do not overwrite. Return conflict metadata for the governed approval/write path. |

## Baseline and verification plan

### Captured baseline: 2026-11-14

CI run #732, Ubuntu x64, Node v22.12.0, 4 CPUs. Five samples per measurement. Times are milliseconds.

| Operation | Dataset | p50 | p95 |
|---|---:|---:|---:|
| Session-log append | 0 events | 1.128 | 2.329 |
| Session-log append | 50,000 events | 45.353 | 65.068 |
| Session-log append | 100,000 events | 82.867 | 90.514 |
| Episodic duplicate check | 100,000 episodes | 265.950 | 289.235 |
| Episodic selective query | 100,000 episodes | 133.019 | 134.148 |

### Additional local baseline: Windows — 2026-11-14

Owner-run local measurement on Windows x64, Node v22.18.0, 8 CPUs, 8,311,836,672 bytes total memory. Five samples per measurement. These results are separate from CI run #732 and must not be pooled with the Ubuntu measurements above.

| Operation | Dataset | p50 | p95 |
|---|---:|---:|---:|
| Session-log append | 0 events | 13.924 | 20.029 |
| Session-log append | 50,000 events | 139.597 | 161.421 |
| Session-log append | 100,000 events | 285.722 | 386.580 |
| Episodic duplicate check | 100,000 episodes | 385.165 | 654.968 |
| Episodic selective query | 100,000 episodes | 207.657 | 242.362 |

The 100k session fixture was 25,788,895 bytes; the episodic fixture was 27,635,492 bytes. The process-wide observed RSS delta was 485,298,176 bytes (~463 MiB), including fixture generation. It is not attributable to one operation. As above, p95 is the maximum of five samples, not a stable tail-latency estimate. Compare only with measurements on a matching OS/runtime/hardware class.

### Independent-process reservation baseline: CI run #744

Ubuntu x64, Node v22.12.0, 4 CPUs. Five samples per process count. Every worker loaded the same persisted daily-budget state file, then attempted to reserve one request after a parent-controlled barrier. The configured daily hard limit was one request. Startup includes worker process creation and module initialization; contention is measured from barrier release until all workers report their reservation result.

| Independent processes | Accepted p50 | Rejected p50 | Excess over hard limit p50 | Startup p50 / p95 ms | Reservation window p50 / p95 ms |
|---:|---:|---:|---:|---:|---:|
| 2 | 2 | 0 | 1 | 269.340 / 275.330 | 0.942 / 1.266 |
| 4 | 4 | 0 | 3 | 453.140 / 463.176 | 3.092 / 6.968 |
| 8 | 8 | 0 | 7 | 846.705 / 882.811 | 6.915 / 9.724 |

All workers were accepted in all five samples at each process count. This is the expected baseline for the current implementation: `Budgets.reserve()` stores held capacity in process memory and does not persist reservations. The shared daily-state file therefore does not coordinate in-flight reservations between processes. This measurement confirms the known oversubscription limitation; it is not a successful shared-reservation result. Phase 2 acceptance must reduce oversubscription to zero using transactional shared state.

The process-startup and reservation-window timings are specific to this GitHub-hosted runner. The reservation-window timings are not SQLite transaction latency and should not be used as a target for the future backend.

Fixture sizes: session log 25,788,895 bytes at 100k events; episodic store 27,635,492 bytes at 100k episodes. The benchmark reports file-size-based read-volume estimates, not OS-level I/O counters. At 100k records, the implementation's append path reads the session file; duplicate checking reads the episodic store twice in this code path; selective query reads it once.

Peak observed RSS delta was 551,690,240 bytes (~526 MiB), but fixture generation contributes materially to this process-wide peak. Do not attribute it to one store operation.

The runner uses five samples, so p95 is the maximum observed sample, not a statistically stable tail-latency estimate. Results are an initial reproducible baseline, not a performance target. Compare future changes on the same runner class and increase sample count for release-quality tail estimates.

### Deterministic indexing baseline: CI run #749

Ubuntu x64, Node v22.12.0, 4 CPUs. Three sequential samples in one process. The fixture contains 30 TypeScript files with 40 exported functions each, plus one 540-function file. All 1,740 chunks were embedded and indexed. The large file alone exceeds the configured 512-chunk embedding-group threshold.

| Measurement | p50 | Maximum of 3 samples |
|---|---:|---:|
| `indexFiles` elapsed time | 306.759 ms | 403.469 ms |
| Throughput | 5,672.2 chunks/s | 5,783.4 chunks/s |
| Process RSS delta | 24,248,320 bytes | 120,786,944 bytes |

Each sample indexed 31 files and 1,740 chunks and made 7 embedding calls. The elapsed timer covers `indexFiles` only; fixture creation, parser/WASM warmup, and LanceDB module loading are outside the timed interval. RSS sampling runs every 5 ms during setup and indexing, so it is process-wide, can miss short-lived peaks, and includes setup. Samples run sequentially in one process; retained heap from earlier samples can affect later RSS deltas. The maximum of three samples is not a statistically stable p95.

This is a pre-PR #177 baseline. PR #177 now rejects over-limit file lists, source bytes, file bytes/lines/chunks, total prepared chunks, and prepared UTF-8 chunk bytes before vector-store mutation. `indexFiles` still prepares all accepted file chunks before embedding groups; `indexGroupChunks` bounds an embedding group, not total prepared memory. This 31-file/1,740-chunk fixture does not measure peak memory near the configured ceilings or large-store behavior. Hashing embeddings are deterministic local test infrastructure and provide no semantic-quality evidence.

### Deterministic semantic reindex baseline: CI run #752

Ubuntu x64, Node v22.12.0, 4 CPUs. Three sequential samples in one process. Each sample reindexed 2,000 persisted semantic facts into a fresh LanceDB collection using deterministic local 64-dimensional hashing embeddings. The embedding provider was configured for batches of 64 facts.

| Measurement | p50 | Maximum of 3 samples |
|---|---:|---:|
| `MemorySemantic.reindex({ reset: true })` elapsed time | 78.332 ms | 142.656 ms |
| Throughput | 25,532.5 facts/s | 27,627.7 facts/s |
| Process RSS delta | 5,005,312 bytes | 75,137,024 bytes |

Every sample indexed 2,000 facts and verified 2,000 vectors. Each made 32 embedding requests: 31 batches of 64 and one batch of 16. The pre-batching implementation in run #752 performed one vector collection upsert containing all 2,000 records.

Fixture generation and LanceDB module loading are outside the timed interval. RSS is sampled every 5 ms during setup and reindex; it is process-wide, includes setup, and can miss short-lived peaks. Samples run sequentially in one process, so retained heap and native allocations from earlier samples can affect later RSS deltas. The maximum of three samples is not a statistically stable p95.

This run measures the pre-batching implementation. PR #121 changes the current path to embed and upsert one 64-fact batch at a time. The complete fact array is still loaded from `semantic.json`, and reindex still restarts from the beginning after interruption; paging and resumable checkpoints remain open. Hashing embeddings are deterministic local test infrastructure and provide no semantic-quality evidence.

### Batched semantic reindex baseline: CI run #43757666162

Ubuntu x64, Node v22.12.0, 4 CPUs. Three sequential samples in one process. Each sample reindexed 2,000 persisted facts using `reindexBatchSize: 64`, deterministic local 64-dimensional hashing embeddings, and 64-record vector upserts.

| Measurement | p50 | Maximum of 3 samples |
|---|---:|---:|
| `MemorySemantic.reindex({ reset: true })` elapsed time | 193.104 ms | 238.922 ms |
| Throughput | 10,357.1 facts/s | 10,384.1 facts/s |
| Process RSS delta | 1,941,504 bytes | 67,715,072 bytes |

Each sample made 32 embedding requests and 32 vector upserts. Both used 31 batches of 64 facts and one final batch of 16. Every sample verified 2,000 indexed facts and 2,000 vectors.

The p50 RSS delta is lower than the pre-batching run #752, but the maximum of three samples remains high because the first sample observed a 67,715,072-byte process RSS delta. RSS is process-wide, includes setup, is sampled every 5 ms, and can miss transient peaks. Three samples are not a stable tail estimate. This change bounds the vector/record working set per upsert; it does not bound the full fact array loaded from JSON or provide resumable checkpoints. The timing increase relative to run #752 reflects 32 sequential upserts instead of one and must not be treated as a like-for-like speed regression without repeated controlled measurements.

### Output capture baseline: Vercel adapter contract

A deterministic fake-client workload is now wired into architecture CI. It tests 99,000, 100,000, 1,000,000, and 8,000,000 ASCII characters on each of stdout and stderr, with a 100,000-byte cap per returned stream. It records elapsed time, observed process RSS delta, returned byte counts, truncation, and sandbox cleanup. CI run #759, Ubuntu x64, Node v22.12.0, 4 CPUs. Three samples per size. Times are milliseconds; RSS values are bytes.

| Source characters per stream | Elapsed p50 / max | Observed RSS delta p50 / max |
|---:|---:|---:|
| 99,000 | 17.312 / 23.943 | 10,092,544 / 10,223,616 |
| 100,000 | 11.248 / 12.494 | 2,621,440 / 7,602,176 |
| 1,000,000 | 12.892 / 19.426 | 3,801,088 / 4,063,232 |
| 8,000,000 | 24.942 / 25.592 | 16,011,264 / 20,262,912 |

For inputs above the 100,000-byte cap, each returned stream contains 100,038 bytes: the 100,000-byte payload plus the 38-byte truncation marker. At or below the cap, output is returned unchanged. The test verifies independent truncation and confirmed sandbox deletion in every sample.

The fake client yields 64 KiB chunks through the same async log iterator used by the adapter; it does not materialize either complete output stream. RSS is sampled every 5 ms while chunks are yielded. RSS is process-wide and can still miss transient allocation peaks; sequential samples share one process. Three-sample maxima are not stable tail estimates. These numbers characterize adapter-side bounded capture, not the real Vercel SDK's internal buffers or remote execution.

The Vercel adapter now consumes the SDK detached-command `Command.logs()` async iterator and applies independent byte caps while chunks arrive. The fake-client baseline verifies that adapter-side retained buffers stay within the configured limit. The adapter sends SIGTERM through the SDK command `kill()` method when either stream first exceeds its cap, then continues draining the iterator until it settles. PR #126's fake-client tests verify that the kill request is issued once, but do not establish whether the real SDK terminates the remote process tree or how it buffers internally. Live SDK buffer behavior, endless-output termination, and remote kill acceptance remain separate requirements.

No numeric estimate is substituted for live SDK-internal buffering or remote command termination behavior.

| Area | Baseline workload | Required measurements |
|---|---|---|
| Session log | 100k events in one session; append at beginning/middle/end of run | Append latency, bytes read per append, recovery time, peak RSS |
| Episodic memory | 100k episodes with duplicate and selective queries | Duplicate-check cost, query latency, rows scanned, peak RSS |
| Reservations | Concurrent independent processes contending for one hard limit | Accepted/rejected count, oversubscription count (must be zero), wait time |
| Indexing | Small files plus one file larger than the configured chunk batch | Peak RSS, batch size, throughput, cancellation latency |
| Semantic reindex | 2,000 persisted facts, deterministic 64-dimensional embeddings, 64-item embedding and vector-upsert batches | Reindex latency, throughput, embedding/upsert batch counts, vector count, peak RSS; full fact-array paging and checkpoints remain open |\n| Output capture | 99k/100k/1M/8M ASCII characters per stream, two streams, 100k returned-byte cap | Adapter latency, process RSS observation, returned bytes, truncation and cleanup; does not measure SDK-internal buffering or endless streams |



The current-code baseline runner is `npm run bench:architecture` (also executed by the `architecture performance baseline` CI job). It records Node/platform/CPU metadata, fixture sizes, p50/p95 timings, file-size-based read-volume estimates, and observed RSS. It measures session-log append at 0/50k/100k events, episodic duplicate-check/selective-query at 100k episodes, independent-process reservations, deterministic indexing, and batched semantic reindex. Adapter-side bounded streaming measurements are recorded above; live SDK-internal buffering and cancel-at-cap remain unmeasured.

## Current indexed-memory performance evidence: CI run #44826849470

The run executed on Ubuntu x64 with Node v22.12.0 and 4 CPUs. It is a three-sample deterministic benchmark run from the merged PR #156 head. These results are current implementation measurements, not service-level production SLOs.

### Retrieval indexing

The fixture contains 31 files and 1,740 chunks, including one 540-chunk file; embedding groups are capped at 512 chunks. The local hashing provider is deterministic test infrastructure and does not measure semantic quality.

| Measurement | p50 | p95 (maximum of 3 samples) |
|---|---:|---:|
| `indexFiles` elapsed time | 264.804 ms | 334.006 ms |
| Throughput | 6,570.9 chunks/s | 7,144.8 chunks/s |
| Observed process RSS delta | 12,451,840 bytes | 112,234,496 bytes |

The implementation still prepares all readable files and chunks before embedding groups. A 512-chunk embedding group bounds each provider request, not the total prepared chunk list. The RSS maximum is a process-wide sample and includes native allocations; it is not attributable only to indexing.

### Semantic reindex

The fixture contains 2,000 persisted facts and verifies 2,000 vectors. Embedding and vector-upsert batches are 64 records, producing 32 requests and 32 upserts per sample. The deterministic local hashing provider does not measure semantic quality.

| Measurement | p50 | p95 (maximum of 3 samples) |
|---|---:|---:|
| Reindex elapsed time | 921.177 ms | 997.219 ms |
| Throughput | 2,171.1 facts/s | 2,272.8 facts/s |
| Observed process RSS delta | 2,244,608 bytes | 67,596,288 bytes |

The source event log is authoritative; the identity index and manifest are rebuildable. Reindex reads indexed fact pages, processes bounded embedding/upsert batches, and persists restart checkpoints after successful idempotent upserts. RSS is sampled every 5 ms during setup and reindex, so it is process-wide and can miss short-lived peaks. Three samples are not a stable tail estimate.

#### Latest semantic reindex sample: CI run #46558030371

The same 2,000-fact fixture ran on Ubuntu x64 with Node v22.12.0 and 4 CPUs. It verified 2,000 vectors using 64-record embedding and vector-upsert batches (32 requests/upserts per sample). Fixture generation and LanceDB module loading were outside the timed interval.

| Measurement | p50 | p95 (maximum of 3 samples) |
|---|---:|---:|
| Reindex elapsed time | 791.892 ms | 829.396 ms |
| Throughput | 2,525.6 facts/s | 2,626.2 facts/s |
| Sampled process RSS delta | 1,347,584 bytes | 68,341,760 bytes |

The RSS p95 is the maximum of only three samples and includes setup; the large gap between p50 and p95 shows substantial run-to-run variance. It is not a stable tail estimate or an isolated measure of the reindex function. The benchmark confirms bounded 64-record batches and checkpointed page reads at 2,000 facts, but does not characterize 100k-fact reindex memory, concurrent readers, or near-limit workloads.

### Session-log and episodic hot paths

| Operation | Dataset | p50 | p95 |
|---|---:|---:|---:|
| Cold session append | 50k events | 47.505 ms | 69.078 ms |
| Warm session append | 50k events | 1.362 ms | 1.742 ms |
| Cold session append | 100k events | 93.372 ms | 95.211 ms |
| Warm session append | 100k events | 1.326 ms | 1.519 ms |
| Episodic index build | 100k episodes | 2,496.398 ms | 2,540.749 ms |
| Warm duplicate check | 100k episodes | 0.988 ms | 1.224 ms |
| Warm ID lookup | 100k episodes | 0.563 ms | 0.683 ms |
| Indexed page, 50 records | 100k episodes | 36.209 ms | 37.412 ms |
| Selective query | 100k episodes | 204.625 ms | 217.217 ms |

The warm session append path reads no existing source bytes when its validated tail cursor remains valid. A cold append after cache invalidation reads the existing log. Episodic selective query still reads the full 27,635,492-byte source file in this benchmark; indexed page and identity lookup are bounded warm paths. These file-size estimates are not OS I/O counters.

### Semantic keyset page benchmark: CI run #44828389243


Ubuntu x64, Node v22.12.0, 4 CPUs. Three index-build samples and fifteen warm-page timings per cursor. The fixture writes 100,000 facts, deletes 25,000, then reinserts one deleted ID. The final live count is 75,001. The source log is 20,475,235 bytes and the rebuilt sidecar index is 11,593,405 bytes.

| Measurement | p50 | p95 |
|---|---:|---:|
| Cold sidecar index rebuild | 4,310.982 ms | 4,404.561 ms (max of 3) |
| Sampled process RSS delta during rebuild and warm reads | 25,427,968 bytes | 26,869,760 bytes (max of 3) |
| Warm 50-record page after cursor 49,999 | 19.953 ms | 25.641 ms |
| Warm 50-record page after cursor 89,999 | 18.225 ms | 25.586 ms |
| Warm 50-record page after cursor 99,899 | 17.867 ms | 20.190 ms |

Warm-page percentiles use 15 timings per cursor. Index-build and RSS percentiles use three samples, so p95 is the maximum observed sample, not a stable tail estimate. RSS is process-wide, sampled every 5 ms, and can miss short-lived peaks. Fixture creation is outside the timed interval. The benchmark also verifies that a deleted-and-reinserted fact moves to the end of insertion order.

These results show that warm cursor page latency is similar at early, middle, and late positions for this workload. They do not establish constant-memory identity indexing: the semantic ID/text projection is still loaded in memory. Crash-during-append recovery, process-restart recovery, cross-process session-log recovery, and large-file memory bounds remain separate requirements.

### Semantic keyset page benchmark at 100k live facts: CI run #46555165713

Ubuntu Linux x64, Node v22.12.0, 4 CPUs. The fixture writes 100,000 facts, deletes 25,000, then reinserts all 25,000 deleted IDs, returning the active projection to 100,000 facts. The event log contains 150,000 operations and is 26,350,000 bytes; the rebuilt compact sidecar is 9,973,979 bytes. Three index-build/RSS samples and fifteen warm-page timings per cursor were collected.

| Measurement | p50 | p95 |
|---|---:|---:|
| Cold sidecar index rebuild | 3,610.508 ms | 3,678.053 ms (max of 3) |
| Sampled process RSS delta during rebuild and warm reads | 28,139,520 bytes | 31,985,664 bytes (max of 3) |
| Warm 50-record page after cursor 49,999 | 22.042 ms | 22.956 ms |
| Warm 50-record page after cursor 89,999 | 20.475 ms | 24.950 ms |
| Warm 50-record page after cursor 99,899 | 18.413 ms | 25.360 ms |

Warm-page percentiles use 15 timings per cursor. Index-build and RSS percentiles use three samples, so p95 is the maximum observed sample, not a stable tail estimate. RSS is process-wide, sampled every 5 ms, and can miss short-lived peaks. Fixture creation is outside the timed interval. The benchmark verifies that reinserting deleted facts moves them to the end of insertion order.

This workload reaches the 100,000 active-fact target after deletion/reinsertion churn. It strengthens the prior 75,001-live-fact benchmark but is not directly comparable across CI runs. It still does not establish constant-memory identity indexing: the semantic ID/text projection remains in memory. Concurrent page readers, long retained-history growth, and reindex metadata-scan memory remain separate work.

### Semantic keyset page benchmark after five full churn cycles: CI run #46556545479

Ubuntu Linux x64, Node v22.12.0, 4 CPUs. The fixture starts with 100,000 facts, performs five full delete/reinsert cycles over all 100,000 IDs, then performs one final delete/reinsert to verify insertion-order movement. The workload contains 1,100,002 total events: 600,001 puts (including 500,001 reinsertions) and 500,001 deletes, returning to 100,000 live facts. The append-only source is 154,600,270 bytes; the compact searchable sidecar is 10,100,000 bytes.

| Measurement | p50 | p95 |
|---|---:|---:|
| Cold sidecar index rebuild | 3,933.808 ms | 3,959.779 ms (max of 3) |
| Sampled process RSS delta during rebuild and warm reads | 70,746,112 bytes | 126,083,072 bytes (max of 3) |
| Warm 50-record page after cursor 49,999 | 12.289 ms | 13.167 ms |
| Warm 50-record page after cursor 89,999 | 11.653 ms | 13.761 ms |
| Warm 50-record page after cursor 99,899 | 11.338 ms | 12.321 ms |

Warm-page percentiles use 15 timings per cursor. Rebuild and RSS percentiles use three samples, so p95 is the maximum observed sample, not a stable tail estimate. RSS is process-wide and sampled every 5 ms; short-lived peaks can be missed. Fixture generation is streamed to disk and is outside the timed interval.

This workload demonstrates bounded searchable sidecar size after 1.1 million durable events and repeated deletion/reinsertion churn, but it does not establish constant-memory rebuild: the 154.6 MB event history produced a sampled RSS delta as high as 126.1 MB. Long-lived retained-history scaling, concurrent readers during rebuild, and near-limit peak memory remain open.

### Cross-process semantic-store acceptance: PR #158

PR #158 adds an independent-process test using four Node workers. Each worker writes 50 unique facts and acquires the store lock per operation. A separate worker deletes 50 facts. The test verifies 200 initial facts, invalidation of a cursor created before the external-process deletion, 150 remaining facts, rebuild of the missing sidecar index and manifest, and reinsertion of a deleted ID at the end of the ordered projection. The test passed in PR-head CI run #44831362470 on Ubuntu and Windows with Node 20.19 and 22.12; post-merge main CI run #44831864535 also passed.

This test establishes cross-process semantic write/delete and cursor invalidation only. It does not test crash-during-append or restart recovery.

### Durable workspace metadata foundation: PR #163

The new SQLite migration adds `workspace_sessions`, idempotency records, and `workspace_capabilities`. `SQLiteWorkspaceStore` supports bounded session listing, task/session lookup, compare-and-set lifecycle transitions bound to owner/lease/fencing token, and adoption with a strictly higher fencing token. Adoption revokes all prior capabilities. Capability tokens are stored only as SHA-256 digests; authorization checks project/task/session/workspace binding, the current fencing token, operation, canonical path prefix, expiry, session state, and revocation. Closing or failing a session revokes its capabilities.

PR-head CI #44835272986 passed the new tests on Ubuntu and Windows with Node 20.19 and 22.12. This is a metadata/authorization store only. The runtime still needs to acquire and verify leases, create and manage provider sessions, enforce grants inside the provider, transfer bounded file bytes, create and validate snapshot manifests, detect/apply changes safely, and recover/clean up provider workspaces.

### Workspace lifecycle orchestrator: PR #165

`WorkspaceRuntime` composes `SQLiteLeaseStore` and `SQLiteWorkspaceStore` over one per-project SQLite database. It creates deterministic task/session workspace IDs under an acquired lease, persists the creating state before provider creation, validates the provider's owner/lease/fencing/expiry response, and only then transitions to ready. Concurrent idempotent opens do not start duplicate provider creation. Capability issuance binds project/task/session/workspace and fencing token; execution checks the current lease and stored capability before calling the provider, and enforces command timeout/output bounds. Provider create/close calls receive the lease fence. Local capability revocation happens before provider revocation. Unconfirmed cleanup leaves the lease active and the session unknown rather than releasing ownership.

PR-head CI #44836850401 passed on Ubuntu and Windows with Node 20.19 and 22.12. The orchestrator deliberately refuses to reopen an existing session without provider-validated recovery. The follow-up transfer-validation layer now rejects non-canonical/traversing and platform-ambiguous paths plus common credential stores and private-key filenames, applies separate file-count and total-manifest-entry quotas, bounds per-file/chunk/aggregate bytes, verifies deterministic ordering and case-fold/file-directory collisions, validates each streamed file incrementally, checks that streamed files exactly match the manifest, and verifies per-file plus canonical manifest SHA-256 digests. These are provider-independent validators only: no provider currently enumerates workspace files, streams bytes, or applies results. Production Vercel integration, provider-side enforcement, actual transfer, secret/symlink exclusion at source enumeration, conflict-safe apply, and recovery remain open.
### Semantic append crash-window recovery: PR #161

The test writes one committed fact through `MemorySemantic`, then appends a second valid `put` event directly to the authoritative `semantic.events.jsonl` without updating the derived index or manifest. A newly booted service instance must detect the source/index revision mismatch, rebuild the sidecar, and return both facts. PR-head CI run #44833502733 passed on Ubuntu and Windows with Node 20.19 and 22.12.

This proves recovery from the specific interruption window after the source append and before sidecar publication. It does not prove recovery from a torn/partial source append or process restart during session-log writes.

### Semantic source append interrupted mid-record: pending CI

A dedicated child process opens the authoritative `semantic.events.jsonl` in append mode, writes and syncs only the prefix `{"op":"put","fact":`, then exits with code 23 before completing the record. The parent boots a fresh semantic service instance, appends a valid fact, and verifies that recovery removes only the incomplete tail while preserving the committed event and the new append. This distinguishes a process interruption during source-record writing from PR #161's crash window after a complete durable append but before sidecar publication. The test has been added; its PR-head CI result is pending.

### Cross-process session-log tail cursor invalidation

PR #174 adds a regression test that warms a JsonlStore instance's lastSeq cursor after sequence 1, appends sequence 2 from a separate Node process through the normal SessionLog path and shared file lock, then verifies the original process detects the external append and allocates sequence 3. The final log contains exactly [1, 2, 3]. PR-head CI is required on Ubuntu and Windows with Node 20.19 and 22.12.

### Bounded retrieval-rank index preparation

PR #177 adds hard ceilings to retrieval-rank indexing: 20,000 raw paths, 128 MiB source bytes, 25,000 prepared chunks, 128 MiB prepared UTF-8 chunk text, 5,000 chunks per file, 1 MiB per file, and 100,000 lines per file by default. Configurable ceilings cannot exceed 50,000 paths, 512 MiB source/prepared bytes, 100,000 chunks, 20,000 chunks per file, 16 MiB per file, or 250,000 lines. Chunk generation enforces both per-file count and byte budgets as it emits chunks. Truncated ripgrep file listings and over-budget indexing return a limit error before vector-store mutation; excessive line counts are rejected before splitting into a line array. These limits bound retrieval-rank preparation, not semantic reindex metadata scans or all process-wide memory.

### Semantic reindex at the configured fact quota: DBG-156

PR #209 branch run #1493 (GitHub Actions run #46561721726, Ubuntu Node 22.12.0) completed a three-sample `MemorySemantic.reindex({ reset: true })` benchmark at the configured 100,000 active-fact ceiling. Fixture generation and LanceDB module loading are outside the timed interval. The benchmark uses deterministic 64-dimensional hashing embeddings, with 64-fact embedding and vector-upsert batches; it measures throughput and process RSS, not semantic quality.

| Measure | p50 | p95 / maximum | Samples |
|---|---:|---:|---:|
| Reindex elapsed time | 98,243 ms | 100,138 ms | 3 |
| Facts per second | 1,017.9 | 1,032.1 | 3 |
| Sampled peak RSS delta | 65,683,456 bytes | 892,276,736 bytes | 3 |

Each sample indexed 100,000 facts and 100,000 vectors using 1,563 embedding requests and 1,563 vector upserts. The durable event log was 34,229,020 bytes; the identity index was 18,920,862 bytes; the index manifest was 58 bytes; the reindex checkpoint was 0 bytes after completion.

**Memory caveat:** sample 0 rose from 273,403,904 bytes RSS to 1,165,680,640 bytes (892,276,736-byte delta). Samples 1 and 2 began at 1,212,690,432 and 1,243,660,288 bytes RSS, then added 58,859,520 and 65,683,456 bytes. The sequential process did not return to its initial RSS baseline between samples. This may reflect native allocator retention or workload warm-up; the benchmark does not establish which. Three samples make p95 the maximum, and the 5 ms sampler can miss short-lived peaks. A fresh-process-per-sample comparison and repeated reindex/cleanup stress are still required before drawing a memory-leak or constant-memory conclusion.

This establishes a quota-level throughput and sampled-memory datapoint only. It does not prove crash/restart recovery, concurrent-reader safety during rebuild, semantic metadata-scan bounds, or production performance.

## Approved deployment and operating policy

The four D-119 owner decisions are approved and binding for the initial implementation:

1. **Deployment topology:** support multiple Harness processes on one host using a supported local filesystem. Multi-machine shared-state operation and arbitrary network filesystems are out of scope until separately designed and approved.
2. **Database ownership:** use one SQLite database per project. Do not use a shared cross-project database in this implementation.
3. **Durable-history retention:** retain durable history indefinitely by default. Do not automatically delete it. Any retention period or deletion workflow requires a separately specified and approved policy.
4. **Workspace crash recovery:** another process may resume a crashed workspace only after the prior lease has expired, ownership is explicitly acquired, and the provider validates recoverability. If any condition cannot be established, create a fresh workspace. Lease expiry alone is not proof that recovery is safe.

These choices are recorded as binding D-119 policy in `docs/decisions.md`. Phase 2 implementation and tests must enforce them. Changing any choice requires a new decision record and migration review.


### 2026-12-01 semantic reindex at the 100,000-fact quota

CI #1569 (`46586623560`) on PR #209 head `51bcd514f644e41c3059e4b49d278c930c40f7d6` passed all 10 mandatory jobs. Three fresh child-process samples reindexed 100,000 active facts each using 64-item embedding and vector-upsert batches, verified 100,000 vectors, and removed their fixtures. Elapsed p50/p95 was 103,859.593/108,598.253 ms; throughput p50/p95 was 962.8/968.1 facts/s; sampled RSS increase p50/p95 was 896,860,160/931,106,816 bytes. The source event log was approximately 32.6 MiB and the compact identity sidecar approximately 18.0 MiB.

Fresh processes eliminate cross-sample RSS carryover, but the outer reindex-core stage retained approximately 839-872 MiB of sampled RSS growth. Nested stage deltas are per invocation and do not explain cumulative retention across 1,563 upsert batches. The result is a measured scaling risk, not proof of a native leak or constant-memory behavior. Cumulative stage attribution and a controlled vector-store comparison remain open (DBG-169).


### Cumulative stage attribution for the 100,000-fact reindex

CI #1576 (`46588306049`) passed all 10 mandatory jobs. Three fresh-process samples each made 1,563 vector-upsert calls. The vector-upsert stage accumulated 713.5-792.3 MiB net RSS change and 792.8-797.5 MiB positive end-of-invocation RSS growth; the outer reindex-core stage accumulated 841.1-846.5 MiB net RSS change. Embedding RSS change was zero, and source-page net changes were small. This locates most growth within repeated vector-upsert invocations, which use LanceDB `mergeInsert` with matched-row updates and inserts. It does not prove a native leak or distinguish LanceDB internal buffers, fragment metadata, and allocator retention.

The measured reindex p50/p95 was 132.95/132.98 seconds, but this profiler version made an extra `process.memoryUsage()` call at every stage end. DBG-172 reuses the observer's sample; a fresh run is required for comparable timing.

### Controlled semantic reindex batch-size comparison: CI run #1603

An end-to-end reindex batch-size comparison on PR #215 used the same 100,000-fact fixture, real LanceDB, deterministic 64-dimensional hashing embeddings, three fresh child processes, and 5 ms RSS sampling. The configured `reindexBatchSize` changed from 64 to 256. This setting controls source-page size and vector-upsert rows per call, so it also reduces page, lock, and checkpoint cycles. The embedding provider independently chunks inputs to at most 64 texts.

| Measurement | 64-row batches, CI #1581 | 256-row batches, CI #1603 |
|---|---:|---:|
| Reindex elapsed p50 | 128.245 s | 34.056 s |
| Reindex elapsed p95 | 128.626 s | 34.972 s |
| Throughput p50 | 779.8 facts/s | 2,936.3 facts/s |
| Throughput p95 | 783.6 facts/s | 2,975.7 facts/s |
| Sampled RSS delta p50 | 902,221,824 B | 193,249,280 B |
| Sampled RSS delta p95 | 904,548,352 B | 194,736,128 B |
| Vector upsert calls per sample | 1,563 | 391 |

The 256-row experiment reduced sampled peak RSS delta by approximately 78.6% and elapsed time by approximately 73.5% versus the 64-row baseline. The embedding provider still processed texts in chunks of at most 64, while the larger reindex page reduced repeated page/lock/checkpoint cycles and the number of vector-upsert calls. The result supports the 256-row end-to-end reindex setting for this workload, but does not isolate how much of the gain comes from fewer upsert calls versus fewer page and checkpoint cycles. It does not prove a native memory leak or generalize to other dimensions, providers, or hardware.

The production default is now 256. The benchmark no longer overrides `reindexBatchSize`; it asserts that the observed maximum vector upsert batch equals the production default. A focused test also asserts the configured default reindex batch size. CI #1672 passed all 10 mandatory jobs and verified this production-default change.



### Latest production-default confirmation: CI run #1672

The latest production-default run used Node 22.12.0 on Linux x64 with 4 reported CPUs, 100,000 facts, 64-text embedding requests, the default 256-fact reindex batch, and three fresh child processes. All 10 mandatory CI jobs passed.

| Measurement | 64-row baseline, CI #1581 | 256-row production default, CI #1672 |
|---|---:|---:|
| Reindex elapsed p50 | 128.245 s | 55.482 s |
| Reindex elapsed p95 | 128.626 s | 56.072 s |
| Throughput p50 | 779.8 facts/s | 1,802.4 facts/s |
| Throughput p95 | 783.6 facts/s | 1,803.1 facts/s |
| Sampled RSS delta p50 | 902,221,824 B | 196,923,392 B |
| Sampled RSS delta p95 | 904,548,352 B | 198,684,672 B |
| Vector upsert calls | 1,563 | 391 |
| Embedding requests | 1,563 | 1,563 |

The CI #1672 production-default run measured about 56.7% lower p50 elapsed time and 78.2% lower p50 sampled RSS delta than the 64-row baseline. It retained 64-text embedding requests and used 391 vector upserts with a maximum upsert size of 256. This is an end-to-end reindex batch-size comparison, not an isolated vector-upsert experiment. It does not identify which part of the combined page/upsert/lock/checkpoint change accounts for the improvement, prove constant-memory behavior, or rule out native allocator retention. Three-sample p95 is the maximum observation; 5 ms RSS sampling can miss short-lived peaks.


### Previous production-default confirmation: CI run #1644

The fresh production-default run used Node 22.12.0 on Linux x64 with 4 reported CPUs, 100,000 facts, 64-text embedding batches, the default 256-fact reindex batch, and three fresh child processes. All 10 CI jobs passed.

| Measurement | 64-row baseline, CI #1581 | 256-row production default, CI #1644 |
|---|---:|---:|
| Reindex elapsed p50 | 128.245 s | 56.376 s |
| Reindex elapsed p95 | 128.626 s | 56.398 s |
| Throughput p50 | 779.8 facts/s | 1,773.8 facts/s |
| Throughput p95 | 783.6 facts/s | 1,789.1 facts/s |
| Sampled RSS delta p50 | 902,221,824 B | 200,933,376 B |
| Sampled RSS delta p95 | 904,548,352 B | 203,481,088 B |
| Vector upsert calls | 1,563 | 391 |

This production-default run conservatively demonstrates about 56% lower p50 elapsed time and 77.7% lower p50 sampled RSS delta versus the 64-row baseline. The earlier explicit-256 experiment in CI #1603 was faster (34.056 s p50, 193,249,280 B RSS p50) than the production-default run #1644, despite the same reported Node/platform/CPU configuration and 391 upserts. These are separate CI runs; do not assume the faster result is guaranteed. The memory result is consistent, while runtime has measurable run-to-run variation. The production-default benchmark and regression test passed in #1644.
