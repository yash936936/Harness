## 2026-12-02 Vercel workspace lifecycle loop

| Loop | Goal | Status | Evidence / next check |
|---|---|---|---|
| WS-CHECKPOINT | Add durable, fenced checkpoint pointer with generation CAS | Implemented, CI pending | DBG-186/187/188/200/203/204. Provider creation publishes generation 1; command, upload, and apply publish immutable manifests and advance the pointer with generation CAS under the active fence. |
| WS-EPHEMERAL | Replace persistent named sandboxes with fresh non-persistent restores | Implemented, CI pending | DBG-195 through DBG-202. Create, command execution, enumeration, snapshot/diff reads and recovery use exact checkpoint restores; close reconciles exact-fence ephemeral resources while preserving snapshots. |

## 2026-12-01 Vercel workspace transfer loop

| Loop | Goal | Status | Evidence / next check |
|---|---|---|---|
| WS-STREAM-216 | Replace provider SDK readdir enumeration with bounded remote find stream | Verified, CI #1675 passed | Uses `find -P workspace` from the dedicated home directory, `%#m`, NUL-delimited parsing, link-count validation, output/entry/file/byte quotas and canonical sorting. Regression tests cover root-path anchoring, unpadded modes, unsorted output, spaces, hardlinks and overflow |
| WS-TRANSFER-READ | Implement bounded no-follow remote byte reads/writes and snapshot creation | Implemented, CI pending | Guest no-follow reader/hasher, private staging writer, bounded host adapters, deterministic manifest builder, per-file collect authorization, Vercel snapshot binding, and fenced durable metadata. `readSnapshotFile()` uses an exact-snapshot deny-all reader and explicit read capability; `collectChanges()` and `readChangeFile()` revalidate under the transfer lock. Reader cleanup failure quarantines the matching fence. Fresh full CI remains required. |
| WS-MANIFEST | Add snapshot manifests, content hashes, secret exclusion and quotas | Implemented, CI pending | Canonical manifest hashes, per-file digests, secret-path exclusion, aggregate quotas, task/session scope, and SQLite persistence under the active owner/lease/fencing token. Checkpoint generation CAS follows provider-confirmed snapshot publication. |
| WS-UPLOAD | Upload a validated full snapshot into an empty checkpoint | Implemented, CI pending | DBG-203. Requires write plus list/collect capabilities, streams exact manifest files into private staging, re-hashes and re-enumerates the installed tree, then publishes a new snapshot/manifest/checkpoint. Non-empty imports are rejected. |
| WS-STAGING | Reconcile staging and orphaned operation sandboxes across crashes | Implemented, CI pending | DBG-206. Upload/apply remove the private staging directory before snapshot publication. Recovery discovers provider-tagged resources, matches stable scope and exact previous owner/lease/fence, deletes known old-fence VMs while preserving checkpoint snapshots, bounds discovery to 10,000 resources, and fails closed on incomplete discovery or cleanup. |
| WS-CONCURRENCY | Prove cross-process transfer locking and stale-fence rejection | Implemented, CI pending | DBG-207. Independent Node worker holds the durable SQLite transfer-state CAS while a second process is rejected; a stale previous owner/fence is rejected after recovery adoption. Fresh full CI is required. |
| WS-APPLY | Stage, validate, atomically apply changes and recover after restart | Implemented, CI pending | DBG-204. Preflights base hashes and all paths before mutation; applies in a disposable restore with no-follow staging/install, verifies the final file set, and publishes only through checkpoint generation CAS. |

# Build plan

Updated 2026-12-02 on the PR #218 workspace-transfer branch. PR #217's low-level transfer primitives passed full CI #1689. PR #218 now includes checkpointed ephemeral lifecycle, snapshot reads/diffs, validated full-snapshot upload, conflict-safe atomic apply, and reader-cleanup quarantine; Loop 16 staging/orphan reconciliation is implemented; Loop 17 cross-process acceptance remains. The latest combined head still requires fresh full CI. This is the active execution queue; detailed exit criteria are in [ROADMAP.md](ROADMAP.md), with evidence and blockers in [STATE.md](STATE.md).

## Current work queue

- [x] **B0: Merge and verify semantic scaling acceptance.** PR #158 merged; four independent writers added 200 facts, a separate process deleted 50, and the test verified cross-process cursor invalidation, sidecar rebuild, and delete/reinsert ordering. PR-head CI #44831362470 and post-merge main CI #44831864535 passed.
- [x] **B1: Publish Phase 3 performance evidence.** PR #157 merged. The 100k semantic fixture included 25k deletions and one reinsertion. Cold sidecar rebuild p50/p95: 4,310.982/4,404.561 ms. Warm 50-row pages p50/p95: 19.953/25.641 ms (cursor 49,999), 18.225/25.586 ms (89,999), and 17.867/20.190 ms (99,899). Sampled process RSS delta p50/p95: 25,427,968/26,869,760 bytes. Other episodic, retrieval-indexing, and semantic-reindex measurements are recorded in [architecture-contracts.md](architecture-contracts.md). Small sample counts and process-wide RSS limits are documented there.
- [~] **B2: Finish Phase 3 recovery and memory bounds.** PR #161 covers interruption after the authoritative semantic event append but before sidecar/manifest update. PR #170 adds a child-process crash after a synced partial semantic source record. PR #174 adds cross-process session-log cursor invalidation. PR #177 adds hard bounds for retrieval-rank file listings, source bytes, line counts, per-file chunk generation, prepared chunk count, and prepared text bytes; over-limit indexing fails before vector-store mutation. Semantic queue depth and embedding batch size are now hard-capped by PR #182. PR #180 compacts the rebuildable semantic sidecar to live facts after rebuild and when update history makes it disproportionately large, while preserving the append-only event log. Still inspect semantic reindex metadata scans, large prepared chunk lists outside retrieval-rank, and large-store/large-file memory behavior.
- [~] **B3: Implement Phase 4 workspace runtime.** PRs #163/#165 establish durable sessions, leases, capabilities, and orchestration. PR #218 now uses checkpoint-based recovery and fresh `persistent: false`, deny-all sandboxes for workspace creation and operations; close-time cleanup discovers exact-fence ephemeral operation orphans (DBG-202). Fresh full CI remains pending. Cross-process crash-window cleanup and live Vercel acceptance remain separate gates.
- [~] **B4: Implement workspace capabilities and transfer.** PR #218 contains bounded no-follow reads/writes, deterministic SHA-256 manifests, SQLite snapshot persistence, checkpoint generation CAS, immutable snapshot reads, diff collection, and changed-file streaming. DBG-203 adds validated full snapshot upload with bounded staging, no-follow install, full-tree verification, and checkpoint CAS; full import is limited to empty checkpoints. DBG-204 adds conflict-safe incremental create/modify/delete apply in a disposable restore, with base-hash checks, no-follow guest operations, final-tree verification, and checkpoint CAS. Loops 13-15 are implemented with regression tests, but latest CI is not verified. Loop 16 staging cleanup/restart reconciliation, cross-process stale-fence acceptance, whole-repository audit, and live Vercel acceptance remain open.
- [~] **B5: Enforce D-110/D-117 built-in profile boundaries.** PR #159 merged and passed full PR-head CI: both built-in profiles omit host `Subprocess`; coding profile rejects `router.needle` and host-backed retrieval. Continue tracing generic exported bundles, direct downstream construction, scripts, desktop paths, and all subprocess consumers. Keep `COMMAND_TOOL` disabled.
- [x] **B6: Strengthen CI acceptance reporting.** PR #157 merged. `ci-pass` requires all mandatory jobs; acceptance gates not run remain explicitly informational and cannot be counted as live provider acceptance.
- [ ] **B7: Complete full source and cross-folder audit.** Inspect all tracked source, tests, scripts, desktop code, generated files, configuration, docs, and call paths. Record duplicates, stale code, hardcoded assumptions, unbounded operations, unsafe defaults, and evidence for every disposition.
- [ ] **B8: Reconcile documentation.** This PR updates active ROADMAP, STATE, BUILD-PLAN, architecture contracts, and audit evidence to the latest merged PRs. Continue removing or clearly labelling stale historical status blocks; verify all docs against code and CI before closing.
- [ ] **B9: Run final acceptance.** Verify migration safety, cross-process behavior, crash recovery, security, compatibility, performance, docs, and Ubuntu/Windows Node 20/22 CI. Close phases only when their exit evidence is complete.
- [ ] **B10: Run live Vercel acceptance.** Owner-run only after explicit project egress authorization, credentials, safe workspace transfer, result synchronization, lifecycle audit, and cleanup checks. S6/S7 remain separate evidence gates.

## Guardrails

- D-110: no Docker, WSL, Crabbox, or host execution.
- D-117: cloud sandbox only; no local or host fallback.
- D-118: Vercel Sandbox is the first provider, not yet end-to-end accepted.
- Never enable `COMMAND_TOOL` before workspace transfer, result sync, lifecycle audit, and policy tests pass.
- D-119: one SQLite DB per project, supported local filesystems only, durable history retained indefinitely by default, guarded workspace recovery.
- Do not weaken policy, suppress dependency audit, or fabricate acceptance evidence.

## Completion reporting

Report implementation, unit tests, CI, live smoke, and owner acceptance separately. A green CI run or fake-client test is not live cloud acceptance.
