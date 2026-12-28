## 2026-12-01 streaming provider enumeration loop

| Loop | Goal | Status | Evidence / next check |
|---|---|---|---|
| WS-STREAM-216 | Replace provider SDK readdir enumeration with bounded remote find stream | Verified, CI #1673 passed | Uses `find -P workspace` from the dedicated home directory, `%#m`, NUL-delimited parsing, link-count validation, output/entry/file/byte quotas and canonical sorting. Regression tests cover root-path anchoring, unpadded modes, unsorted output, spaces, hardlinks and overflow |
| WS-TRANSFER-READ | Implement bounded no-follow remote byte reads/writes | Pending | Use remote file handles or a verified guest-side streaming helper; do not use host paths or local fallback |
| WS-MANIFEST | Add snapshot manifests, content hashes, secret exclusion and quotas | Pending | Must bind metadata to the active task/session/fencing scope |
| WS-APPLY | Stage, validate, atomically apply changes and recover after restart | Pending | Must compare base hashes and apply no paths on any conflict |

## 2026-12-28 web UI Phases 2–8

The active, stable loop ledger for the browser UI is maintained in [WEB-UI-ROADMAP.md](WEB-UI-ROADMAP.md). It records Phases 0–8, CI verification, capability blockers, and browser acceptance. Do not duplicate that ledger here.

Current branch: `main`, commit `b97c35c94ac6d95af213e94f5557613230ac0ae8`. PRs #230, #233, #234, #225, #226, #235 and #236 are merged; superseded PRs #209, #213 and #219 are closed without merging. Post-merge main CI #2494 passed all 10 jobs on Ubuntu/Windows Node 20.19.0 and 22.12.0, architecture baseline, docs drift, dependency/security, license inventory, informational acceptance-gates-not-run, and ci-pass. PR #235 adds process-token enforcement to all API routes except same-origin session bootstrap. PR #236 skips unchanged polling renders. Remaining UI work is browser/accessibility/responsive acceptance followed by live Vercel acceptance last. Workspace transfer/restore/apply, semantic search without embeddings, and evaluation scoring/run history remain blocked as documented in the UI roadmap.

# Build plan

Updated 2026-11-21 against main `d0c2639a834841e70002a3e32f1b5068ac15d2ef` (PR #165 merged). Post-merge main CI #44837164572 is in progress. This is the active execution queue; detailed exit criteria are in [ROADMAP.md](ROADMAP.md), with evidence and blockers in [STATE.md](STATE.md).

## Current work queue

- [x] **B0: Merge and verify semantic scaling acceptance.** PR #158 merged; four independent writers added 200 facts, a separate process deleted 50, and the test verified cross-process cursor invalidation, sidecar rebuild, and delete/reinsert ordering. PR-head CI #44831362470 and post-merge main CI #44831864535 passed.
- [x] **B1: Publish Phase 3 performance evidence.** PR #157 merged. The 100k semantic fixture included 25k deletions and one reinsertion. Cold sidecar rebuild p50/p95: 4,310.982/4,404.561 ms. Warm 50-row pages p50/p95: 19.953/25.641 ms (cursor 49,999), 18.225/25.586 ms (89,999), and 17.867/20.190 ms (99,899). Sampled process RSS delta p50/p95: 25,427,968/26,869,760 bytes. Other episodic, retrieval-indexing, and semantic-reindex measurements are recorded in [architecture-contracts.md](architecture-contracts.md). Small sample counts and process-wide RSS limits are documented there.
- [~] **B2: Finish Phase 3 recovery and memory bounds.** 2026-12-01 follow-up on `perf/semantic-memory-inmemory-text-index` removes the in-memory semantic duplicate-check full-array allocation and linear text scan by maintaining a normalized text-to-ID map; regression coverage and CI are pending. Remaining metadata-scan, near-limit memory, and restart stress evidence stays open. PR #161 covers interruption after the authoritative semantic event append but before sidecar/manifest update. PR #170 adds a child-process crash after a synced partial semantic source record. PR #174 adds cross-process session-log cursor invalidation. PR #177 adds hard bounds for retrieval-rank file listings, source bytes, line counts, per-file chunk generation, prepared chunk count, and prepared text bytes; over-limit indexing fails before vector-store mutation. Semantic queue depth and embedding batch size are now hard-capped by PR #182. PR #180 compacts the rebuildable semantic sidecar to live facts after rebuild and when update history makes it disproportionately large, while preserving the append-only event log. Still inspect semantic reindex metadata scans, large prepared chunk lists outside retrieval-rank, and large-store/large-file memory behavior.
- [~] **B3: Implement Phase 4 workspace runtime.** PR #163 adds durable task-scoped session metadata, idempotent creation, fenced lifecycle transitions/adoption, and capability records. PR #165 adds the backend-neutral orchestrator wired to SQLiteLeaseStore. PR #175 adds VercelWorkspaceSessionProvider with persistent sandbox creation/reattachment, project egress consent, deny-all networking, a dedicated unprivileged Linux user, scope-tag verification, SQLite capability/fencing checks, bounded and secret-redacted output, and a required snapshot after initialization and every command. PR #195 requires the dedicated user's home path to equal `/home/harness` on creation and reattachment. PRs #203-204 implement provider-validated recovery, remote fence rotation, SQLite adoption, and prior-capability revocation. Still verify uncertain remote tag/snapshot reconciliation and define safe cleanup when egress consent is revoked.
- [~] **B4: Implement workspace capabilities and transfer.** PR #163 persists SHA-256 capability digests and enforces project/task/session/workspace binding, fencing token, operations, path prefixes, expiry, and revocation. PR #165 checks the grant and lease before command execution. PR #169 adds local validators for separate file/entry quotas, canonical paths and known-secret-path rejection, deterministic manifests, bounded incremental chunk streams, exact manifest-to-stream matching, per-file and manifest SHA-256 integrity, and collision/byte-accounting rejection. PR #175 implements Vercel session execution. PR #179 centralizes secret-path detection and rejects Harness/Git/dependency internals. PR #186 requires snapshot creation to carry workspace, session, capability, and fencing scope. Provider-backed metadata enumeration now rejects secret paths, symlinks, special files, hard-linked files (`nlink !== 1`), case collisions, and paths resolving outside the workspace; PR #212 additionally rejects oversized `readdir()` results before local sorting/traversal (the SDK's initial array allocation is still unbounded). Still implement a bounded no-follow byte reader/writer, manifest/hash production from actual bytes, conflict-safe governed apply, provider recovery, and cleanup.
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


## 2026-12-26 web UI Phase 5–6 follow-on (historical baseline)

Superseded by the 2026-12-27 implementation loop below. At this point the memory follow-on was still blocked on task/session foundations.

- Phase 6 partial: bounded episodic-memory API/UI pages and current-process automatic-compaction metadata; focused route/client tests added; CI pending.
- Phase 6 blocked: session discovery/event paging/detail/resume/fork until a crash-consistent catalog and byte-offset index bound cold I/O and restart recovery.
- Phase 5 blocked: durable task records/idempotency and policy-owned persistent approval inbox/CAS must be implemented on the existing per-project SQLite database before task/approval routes.
- Browser/accessibility, live-provider, and Vercel acceptance remain deferred by owner instruction. `COMMAND_TOOL` remains disabled.

## 2026-12-27 web UI implementation loop

Active branch: feat/ui-phase5-task-approval-api, PR #234, based on PR #233's feat/ui-phases-5-6-memory-current branch. PR #233 is a draft based on PR #230's feat/ui-phases-2-4-secure-api; PR #230 is a draft against main. The dependency chain is intentionally stacked and PR #234 must not be merged to main until its dependencies are accepted. Main at the last inspected point was a909067f4be12f6ed7fa5b9e40a3cda79c0783cd; the PR #233 base was two commits behind main and requires rebase/reconciliation before merge. Phase 5 task/approval persistence/UI, Phase 6 indexed session UI with persisted byte-offset checkpoints and bounded on-demand reconciliation, project retrieval, read-only workspace metadata, evaluation readiness, and consolidated settings are implemented in source. Fresh full CI on the latest PR #234 head is pending; code is not marked verified.

Next implementation/verification order:
1. Fix any full-CI findings on the current head and update the generated docs/state ledger.
2. Complete remaining backend/UI gaps only where the active profile exposes an accepted service. Do not add workspace transfer or restore controls before provider lifecycle and cleanup acceptance.
3. Keep evaluation scorer access disabled until the owner completes D-109 and verifies the provenance commit; do not run scorers from the UI.
4. Finish browser keyboard/focus/screen-reader/reduced-motion/responsive checks after implementation and CI.
5. Run Vercel acceptance last, only with the required owner authorization and separate sandbox/model egress controls.

The task, approval, task-timeline, and session-index schemas are migrations 9–12 of the canonical project SQLite ledger shared with budgets, rate limits, workspaces, and snapshots. No second migration ledger is permitted.

