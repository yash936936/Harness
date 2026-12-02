## 2026-12-02 current Phase 4 workspace transfer state

PR #218 now contains the D-118 ephemeral lifecycle migration: creation publishes a generation-1 checkpoint from a fresh non-persistent sandbox; command execution, enumeration, snapshot collection, change collection, changed-file reads, snapshot reads, and recovery restore exact committed snapshots into uniquely named non-persistent deny-all sandboxes. Close-time provider-tag discovery reconciles only exact owner/lease/fence resources and preserves snapshots referenced by checkpoints.

The provider persists canonical content-hashed manifests and advances command checkpoints through generation CAS. It implements metadata-only diff collection, bounded no-follow snapshot/change reads, and validated full-snapshot upload for empty checkpoints. Upload validates scope and capabilities, streams exactly the manifest's files into private staging, verifies hashes and metadata, re-enumerates the installed tree, then publishes a new snapshot/manifest/checkpoint. Conflict-safe incremental create/modify/delete apply is implemented in a disposable checkpoint restore with base-hash preflight, no-follow staging/install, final-tree verification, and generation CAS. Loops 16 and 17 are implemented with regression coverage: staging cleanup and previous-fence orphan reconciliation, plus independent-process transfer-lock and stale-owner rejection. A follow-up audit fixed a no-op SQLite session-CAS acceptance bug (DBG-208), removed an unbound orphan-reader scope fallback (DBG-209), bounded streamed path-validation metadata to one full-path record per entry (DBG-210), protected the active checkpoint manifest from fenced deletion (DBG-211), prevented incremental file-only diffs from silently dropping directory changes (DBG-212), and removed the snapshot-list N+1 full-database read pattern (DBG-213). All remain CI-unverified.

Snapshot-reader cleanup quarantine (DBG-190) is included in PR #218 and passed the full CI matrix: deletion failure is surfaced, and only the matching active fence is transitioned to `unknown`; newer fences remain untouched.

Checkpoint retention was corrected after a recovery-path audit: checkpoint metadata now expires with the immutable provider snapshot retention window (configured maximum seven days), not the prior session lease. Checkpoint publication remains fenced by the active session and lease. Recovery validates that the checkpoint expiry equals manifest creation time plus the configured snapshot retention, allowing a valid committed snapshot to be restored after the previous lease expires without extending the provider snapshot itself. A regression now proves checkpoint metadata remains readable after lease expiry.

Snapshot reads now use explicit `read` capability, bind the temporary reader scope to the exact snapshot ID and reader role, recheck fence/egress/capability during streaming, and quarantine the matching session as `unknown` if reader deletion cannot be confirmed. This correction is committed but not yet CI-verified.

**Verification boundary:** PR #217's latest recorded CI run #1705 passed (earlier full CI #1689 also passed). PR #218 code head `813ae0b36ef11231ad619a9a97b02169b14915a5` passed full GitHub Actions run #1731 across Ubuntu/Windows Node 20/22, docs, security/dependencies, license inventory, architecture baseline, and `ci-pass`. The documentation synchronization commit following this verification requires a fresh CI run. Vercel preview/rate-limit status is not CI or provider acceptance. No local tests/typecheck or live Vercel calls were run. The Vercel deployment rate-limit status is not CI. Live Vercel acceptance remains deferred and `COMMAND_TOOL` remains disabled.

## Remaining Phase 4 execution queue

1. Run the whole-repository D-110/D-117 reachability, security, edge-case, and performance audit.
2. Use an approved remote runner to regenerate component docs and append implementation/review events with the repository scripts. D-117 forbids substituting local host commands; no event is fabricated.
3. Obtain fresh full Ubuntu/Windows Node 20/22 CI for the complete PR #218 head and resolve every failure.
4. Reconcile stacked PR base/mergeability and merge only complete, CI-passing PRs that are mergeable.
5. Run live Vercel acceptance last, under the previously granted authorization. Keep `COMMAND_TOOL` disabled until policy integration and all acceptance gates pass.

## 2026-12-02 PR #218 command checkpoint advancement

Successful provider commands now snapshot the resulting workspace, restore that exact immutable snapshot into a temporary deny-all reader, enumerate the tree with bounded metadata parsing, hash regular files one at a time, persist the validated manifest, and compare-and-set the checkpoint from generation N to N+1 while the same workspace fence remains in running state. Command execution now requires execute plus root-scoped list and collect capability authority. The reader is deleted after collection; cleanup failure attempts a fenced transition to unknown and never mutates a newer fence.

A success regression verifies generation 1 advances to generation 2 with the new snapshot manifest before the command result returns. A collection-failure regression verifies the generation-1 checkpoint remains current and the session becomes unknown. This closes the command-success checkpoint gap but not recovery: recover() still resumes and re-tags the named persistent sandbox, create() still requests persistent:true, and getSandbox() still uses named get/resume. D-118 remains open. CI for the latest branch head is still absent; no local tests/typecheck or live Vercel acceptance were run.

## 2026-12-02 PR #218 CI failure reconciliation

The historical PR #218 run #1709 (46602561188) failed on its merge commit: Windows Node 20/22 and Ubuntu Node 20/22 typecheck reported TS2304 for the missing limits fixture in test/sandbox-vercel-transfer-streams.test.ts; the docs job reported stale generated export order in docs/components/sandbox-vercel.md. The current PR branch contains the top-level WorkspaceTransferLimits fixture and full hash arguments. The component inventory was regenerated from the current source export order, and docs/FAILURE-LEDGER.md was regenerated from the append-only event log. These corrections are not verified because no workflow run exists for the latest PR head. No local commands were run.

## 2026-12-02 PR #218 initial checkpoint publication

VercelWorkspaceSessionProvider.create() now requires both snapshot and checkpoint stores. After initializing the workspace and confirming the provider snapshot, it persists an empty validated manifest and advances checkpoint generation 1 under the current creating fence before returning a ready session. SQLiteWorkspaceSnapshotStore.save() now permits the creating state for this first manifest. Creation cleanup does not request orphan-snapshot deletion, avoiding accidental removal of a checkpoint if publication partially succeeds.

A regression asserts that a session cannot become ready without a persisted generation-1 checkpoint and matching empty manifest. The fake provider now returns unique snapshot IDs so repeated snapshots cannot collide in tests. This is only the initial checkpoint step: successful commands still do not advance the pointer, recovery still retrieves the named persistent sandbox, and D-118 remains non-compliant until every task sandbox is restored as fresh persistent:false. CI remains unverified; no local commands or live Vercel calls were run. Keep COMMAND_TOOL disabled.

## 2026-12-02 PR #218 checkpoint-store hardening

DBG-187 adds indexed-column integrity checks, expired-pointer rejection, session/lease expiry bounds, and support for post-command manifest/checkpoint metadata persistence while the session remains `running`. This is metadata-only after the provider confirms command completion and snapshot creation; it does not permit concurrent enumeration during an active command. Provider integration remains pending.

## 2026-12-02 PR #218 checkpoint-store implementation

DBG-186 adds a fenced, generation-based durable checkpoint pointer to SQLite. The store only advances when the current active workspace fence is in `creating`, `transferring`, or `running` and the referenced snapshot manifest was saved by that same fence. Manifest metadata may be persisted in `running` only after provider-confirmed command completion and snapshot creation; active enumeration remains restricted to `transferring`. The checkpoint JSON has a SHA-256 integrity check. Regression tests cover initial publication, stale generation replay, monotonic advancement, stale owner rejection, and uncommitted snapshot rejection. Provider lifecycle integration is still pending; this does not yet make the Vercel provider D-118 compliant.

## 2026-12-01 PR #218 remaining transfer work and decision blocker

DBG-185 supersedes DBG-184's owner-action wording. D-118 already explicitly requires non-persistent Vercel sandboxes; the current provider's `persistent: true` creation and named-sandbox reattachment/recovery are implementation non-compliance, not an ambiguous decision. No owner clarification is needed to follow D-118. Redesign the provider around fenced durable snapshot checkpoints restored into fresh `persistent: false` sandboxes. Snapshot upload, staging recovery, and atomic apply remain blocked until this lifecycle is implemented and tested. Keep `COMMAND_TOOL` disabled.

## 2026-12-01 PR #218 fenced snapshot creation

PR #218 adds a digest-only guest hash mode using the existing no-follow reader. It uses a fixed-size buffer, emits only SHA-256, checks exact size and metadata stability, and revalidates root, parent and leaf identities. The host adapter bounds output, validates the digest and exit code, and terminates/waits for failed or cancelled remote commands. A deterministic manifest builder hashes one file at a time from sorted metadata, enforces secret-path and canonical-path policy, checks modes and file/entry/per-file/aggregate quotas, reconciles metadata totals, and computes canonical manifest SHA-256.

`VercelWorkspaceSessionProvider.createSnapshot()` now requires a matching workspace/task/session/fence and both list and collect capability operations. It authorizes collect at the workspace root and each file path, enumerates bounded metadata, hashes files sequentially, seals the sandbox, and binds the manifest to the confirmed Vercel snapshot ID. File contents never enter host memory through the hash path.

The first PR #218 CI run found a stale generated component inventory and test-fixture issues; generated docs and fixtures were updated. Static review also corrected the guest script's newline escaping. A further state-guard regression was found: provider snapshot creation allows running sessions, so the SQLite store must allow them too. Fresh full CI on the latest branch head remains pending. The Vercel status check reports the account's daily deployment cap; this is separate from GitHub Actions CI and live Vercel acceptance remains deferred.

`SQLiteWorkspaceSnapshotStore` persists validated manifests with a checksum and enforces the current owner, lease, and fencing token. Its save/delete paths accept only ready and transferring sessions. `running` is reserved for active commands and is rejected. `VercelWorkspaceSessionProvider.readSnapshotFile()` now validates the persisted manifest and collect capability, restores the immutable snapshot into a unique deny-all reader sandbox, and exposes bounded no-follow chunks whose size and SHA-256 are checked by the existing stream adapter. Authorization and fence state are rechecked for every yielded chunk, and the reader sandbox is deleted when iteration ends or is cancelled. Live workspace enumeration, snapshot hashing, and `collectChanges()` acquire the `transferring` state using a compare-and-set transition from `ready`; this prevents command execution from racing a snapshot. Safe failures return to `ready`, while uncertain remote cleanup moves the session to `unknown`. `collectChanges()` now compares guest-computed current hashes against the persisted base manifest and returns sorted create/modify/delete metadata. `readChangeFile()` recomputes the base diff while holding the transfer lock, confirms the same create/modify digest and size, then streams through the no-follow reader with per-chunk capability/fence checks. Snapshot upload, staging cleanup/restart reconciliation, conflict-safe atomic apply/recovery, and live Vercel acceptance remain open. No local commands or live Vercel calls were run. Keep `COMMAND_TOOL` disabled.

## 2026-12-01 bounded workspace byte-transfer primitives

PR #217 adds low-level guest-side transfer helpers and host streaming adapters. Reads are rooted at the dedicated workspace directory and use no-follow opens for every path component; regular-file, single-link, metadata-stability, byte-count, and SHA-256 checks fail closed. Base64 log output is decoded incrementally into bounded contiguous chunks, with stderr/output caps and remote termination on cancellation or early consumer exit. Writes stream stdin into an exclusive temporary file under the dedicated user's `.harness-transfer` tree, verify size and SHA-256, split arbitrary input reads into configured bounded writes, and publish without overwriting an existing target. The staging tree is same-user data, so a future apply implementation must re-open and re-hash it.

Full CI #1689 (`46600698393`) passed all mandatory jobs and `ci-pass`: Ubuntu Node 20/22 each passed 1,469 tests with 10 skipped; Windows Node 20/22 each passed 1,445 tests with 34 skipped. Docs/component drift, dependency/security, license inventory, and architecture benchmark also passed. Earlier PR #217 parser, generated-doc, and stale test-expectation failures were corrected and logged in `docs/logs/events.jsonl` and `docs/debug.md`.

This is not yet `WorkspaceTransferProvider` integration. Snapshot manifests and actual-byte hash production, aggregate snapshot quotas, fenced/capability-checked transfer orchestration, diff collection, conflict-safe atomic apply/recovery, and live Vercel acceptance remain open. No local commands or live Vercel calls were run. Keep `COMMAND_TOOL` disabled.

## 2026-12-01 bounded workspace byte-transfer primitives

Draft PR #217 is stacked on PR #216. It adds reusable transfer I/O primitives, not a complete `WorkspaceTransferProvider`:

- Reads run a fixed guest Node script from the dedicated workspace user's home. The script opens the workspace root and each parent component without following symlinks, rejects special files and hard links, and revalidates the parent path and leaf inode after reading.
- The guest reader emits Base64 through the command log stream. The host decodes incrementally into bounded chunks and checks the exact encoded/decoded length, SHA-256, exit code, stderr cap, and cancellation.
- Writes stream host chunks through command stdin into a mode-0700 `.harness-transfer` directory under `/home/harness`, outside the workspace tree. The guest writer uses no-follow directory opens, exclusive temporary files, size/hash validation, and no-overwrite publication.
- The staging directory is owned by the same dedicated user, so it is not a boundary against same-user processes. Before any future apply, the provider must re-open staged files without following symlinks and verify their hashes while holding the transfer lifecycle lock.
- Full required CI passed in run #1689 (`46600698393`), including Ubuntu/Windows Node 20 and 22, tests, typecheck, lint, docs, security, license, architecture, and `ci-pass`. Live Vercel acceptance was not run.

Still pending: provider lifecycle wiring, actual-byte snapshot manifest/hash production, aggregate quotas, diff collection, staging cleanup and restart reconciliation, conflict checks, atomic apply, and final owner-authorized Vercel acceptance.

## 2026-12-01 provider enumeration continuation

PR #212 passed full CI #1612 with bounded SDK readdir enumeration, but the SDK still materializes one complete directory array. Follow-up PR #216 replaces the provider's list path with a remote argv-only find command and incremental NUL-delimited metadata parser. The parser rejects symlinks, special files, hard links, secret paths, collisions and over-limit records; the collector enforces output-byte, entry, file-count, per-file and total-byte limits and sorts the bounded metadata before returning it.

PR #216 review follow-up anchors the command at the dedicated user's home directory and uses `find -P workspace`, avoiding the mutable workspace root as the process cwd. It also uses `%#m` and accepts valid one-to-four digit octal modes while retaining the privileged-mode rejection. Directory metadata size is normalized to zero. The three automated review threads are resolved. CI #1673 (`46596679938`) passed all 10 mandatory jobs, including Ubuntu/Windows Node 20.19.0 and 22.12.0, docs, security, license, architecture, and `ci-pass`. No local command or live Vercel test was run; GNU `find -printf` and SDK NUL preservation remain live acceptance checks.

The local SDK readdir helper remains for isolated unit tests; the provider no longer uses it. GNU find -printf support and preservation of NUL bytes through SDK logs must be verified only during the final authorized Vercel acceptance stage.

# Current project state

## 2026-12-01 provider workspace enumeration audit

- Main baseline remains `f10b42d431d1def70272ffd543945ea078340f48`; PR #212 is open and unmerged. It adds an early `maxEntries` check immediately after provider `readdir()`, before local name-array allocation/sort and per-entry metadata calls. Its regressions cover root/entry symlink identity, hard-link exclusion, secret/special-file/path-collision checks, oversized listings, and snapshot/stop cleanup. All 10 mandatory CI jobs passed in run #46556923466; latest docs/event-log head `93810ee9152cf76b33ad960e1f5f6864c13d25e8` passed all 10 mandatory jobs in run #46558661468. An earlier docs-sync run had one transient 5-second policy integration test timeout on Ubuntu Node 22; the isolated retry passed without code changes, and the subsequent full matrix passed cleanly.
- Main already wires provider-backed metadata-only enumeration with secret-path, symlink, special-file, case-collision, root-containment, and quota checks. PR #212 hardens it by requiring exact root and entry realpath identity (including in-root symlink-swap rejection), requiring regular-file `lstat().nlink === 1` to block hard-link aliases, and rejecting oversized `readdir()` results before local sorting/traversal. These checks bound Harness's additional work but cannot bound the Vercel SDK's initial array allocation; a paged/streaming listing API is still needed. Missing or malformed link counts fail closed.
- Phase 4 transfer remains incomplete: no provider no-follow byte reader/writer, actual-byte manifest/hash generation, conflict-safe governed apply, or live Vercel acceptance. Provider-validated recovery/adoption exists through PRs #203-204; uncertain remote tag/snapshot reconciliation and safe cleanup when egress consent is revoked remain open. Do not enable `COMMAND_TOOL`.

## 2026-11-21 current verified state

- Main commit: `0bbd15617f250d42484fd1164e383fda7aae7f5f`, PR #159 merged. Post-merge main CI #44832920650 passed all mandatory jobs.
- PR #158 merged cross-process semantic acceptance. Four independent writers added 200 facts, a separate process deleted 50, and tests verified cursor invalidation, sidecar rebuild to 150 live facts, and delete/reinsert ordering. PR-head CI #44831362470 and post-merge main CI #44831864535 both passed.
- PR #159 merged D-117 profile hardening. Neither built-in profile registers host `Subprocess`; `profile-coding` also rejects `router.needle` and disables host-backed `retrieval.grep`, `retrieval.rank`, and `retrieval.tools`. Regression tests verify the services are absent and configuration fails closed. PR-head CI #44832567598 passed.
- PR #161 merged a semantic crash-window test. It appends a valid durable event without updating the disposable sidecar/manifest, starts a fresh service instance, and verifies the index is rebuilt and both committed facts remain. PR-head CI #44833502733 passed.
- PR #157's performance benchmark and CI reporting changes are merged. The informational `acceptance gates NOT RUN` job is explicitly not acceptance; `ci-pass` requires all mandatory jobs.
- Phase 2 SQLite coordination is complete through PR #140, including transactional budget reservations, rate-limit windows/concurrency permits, and fenced leases.
- Phase 3 has bounded session-log reads, episodic indexes/pages, append-only semantic events, rebuildable semantic indexes, quotas, cursor invalidation, checkpointed reindex, a 100k semantic-page benchmark, and independent-process semantic writer/deletion tests. It remains open for crash-during-write/restart recovery, additional cross-process cache/session-log recovery, large-file memory bounds, and full audit closeout.
- Performance evidence and measurement caveats are in [architecture-contracts.md](architecture-contracts.md). The 100k semantic fixture had 25k deletions and one reinsertion. Cold index rebuild p50/p95 was 4,310.982/4,404.561 ms. Warm 50-row pages were 19.953/25.641 ms at cursor 49,999, 18.225/25.586 ms at 89,999, and 17.867/20.190 ms at 99,899. Sampled RSS delta p50/p95 was 25,427,968/26,869,760 bytes.
- Phase 4 now has a backend-neutral runtime orchestrator and a persistent Vercel session provider. PR #163 adds SQLite task-scoped sessions, fenced lifecycle transitions, hashed capabilities, path/operation/expiry authorization, and revocation. PR #165 wires WorkspaceRuntime to SQLiteLeaseStore for fenced create/execute/close and fail-closed cleanup. PR #175 adds VercelWorkspaceSessionProvider with project egress checks, deny-all networking, a dedicated unprivileged Linux user, durable scope tags, capability/fencing checks, bounded and secret-redacted output, and a required snapshot after initialization and every command. PR #195 requires the Vercel `harness` user's home directory to equal `/home/harness` at creation and reattachment. Provider-validated recovery/adoption after lease expiry, restart recovery, byte-level transfer, secret/symlink-safe enumeration, conflict-safe result application, and live Vercel acceptance remain open. PR #169 transfer validators are local-only and do not move bytes. PR #179 centralizes secret-path detection across local tools and transfer validation. PR #186 requires capability/fence scope for snapshot creation.
- D-110/D-117/D-118/D-119 remain binding. Built-in profiles no longer expose host subprocess execution, and the host-executable router backend is no longer exported from the runtime bundle. Generic Subprocess/retrieval bundles, Crabbox source, scripts, desktop paths, and downstream direct construction still require the full reachability audit. Do not enable `COMMAND_TOOL`.
- Live Vercel acceptance is not performed by CI. It requires explicit owner-run project egress authorization and credentials; the informational not-run job is not evidence of acceptance.

## Remaining execution queue

1. Finish the post-merge main CI run #44832920650.
2. Complete Phase 3 recovery from interruption during source append itself, cross-process session-log/cache recovery, and memory-bound evidence.
3. Finish the repository-wide D-110/D-117 subprocess and indirect execution audit.
4. Complete provider-validated Vercel recovery/adoption, restart recovery, source enumeration with secret/symlink/special-file exclusion, bounded byte transfer, conflict-safe governed apply, and cleanup when egress consent is revoked. Live Vercel acceptance remains owner-authorized and is not established by fake-client CI.
5. Complete the file-by-file audit and reconcile every active status document.
6. Run final migration, cross-platform, security, performance, documentation, and owner-authorized Vercel acceptance.

## Historical status snapshots

## Historical snapshot: unified completion-loop status (PR #156 baseline)

- Main commit: `2a2a60315a1e6db8b448c9c7d48a460c5bfb75b5`, merged from PR #156.
- PR #156 is merged. Its semantic insertion-order tombstone fix passed CI run #44826849470, all 10 jobs, including Ubuntu/Windows Node 20.19.0 and 22.12.0, typecheck, lint, tests, docs, security/dependencies, licenses, and architecture benchmarks.
- Post-merge main CI run #44827470725 was still in progress at the last status check. Docs, license inventory, security/dependency audit, Ubuntu Node 22.12, and architecture baseline had passed; the remaining platform test jobs were still running. Do not claim post-merge CI is complete until the run concludes.
- Phase 2 shared SQLite coordination is implemented through PR #140. The audit records the Windows Node 20 regression, legacy budget import, explicit task identity/shared task reservations, and LLMService shared-store integration as resolved; PR #140 CI run #918 passed the required matrix.
- Phase 3 implementation includes bounded session-log tail reads, indexed episodic identity and pages, append-only semantic events, rebuildable semantic indexes, bounded searchable-fact quotas, cursor invalidation, paged checkpointed reindex, and the 100k-event semantic-page benchmark. PR #170 adds a child-process crash test for partial semantic source append; PR #174 adds cross-process session-log tail-cache invalidation. PR #177 adds bounded retrieval-rank index preparation: hard file/byte/line/chunk limits, bounded per-file chunk emission, and fail-closed truncated file listings. PR #179 centralizes secret-path detection across local tools and workspace transfer and rejects Harness/Git/dependency internal paths. PR #182 hard-caps semantic pending operations at 4096 and reindex embedding/upsert batches at 1000. PR #180 compacts the rebuildable semantic sidecar to live facts after rebuild and when historical index entries dominate, without trimming durable event history. Remaining Phase 3 work includes semantic reindex metadata scans, large prepared chunk lists outside retrieval-rank, and large-store/large-file memory evidence.
- CI run #44826849470 produced refreshed measurements for session-log/episodic paths, retrieval indexing, and 2,000-fact semantic reindex. Exact values and measurement caveats are in [architecture-contracts.md](architecture-contracts.md).
- The new `bench:semantic-page` script ran in CI architecture job #44828389243 on a 100k-event source with 25k deletions and one reinsertion. Cold index build p50/p95 was 4,310.982/4,404.561 ms; warm 50-row page p50/p95 was 19.953/25.641 ms at cursor 49,999, 18.225/25.586 ms at 89,999, and 17.867/20.190 ms at 99,899. Sampled RSS delta p50/p95 was 25,427,968/26,869,760 bytes. These are small-sample process-wide measurements; concurrent-writer and crash-recovery stress tests remain open.
- Phase 4 SQLite fenced leases, task-scoped session metadata, capability records, and the backend-neutral `WorkspaceRuntime` exist in PRs #163 and #165. The transfer contract and local validators now enforce separate file/entry quotas, canonical paths, deterministic manifests, bounded incremental chunk streaming, exact manifest-to-stream matching, common credential/private-key path rejection, and SHA-256 integrity. Provider file enumeration, actual remote byte transfer, secret/symlink exclusion, provider-side enforcement, conflict-safe result application, and crash recovery remain unimplemented.
- D-110/D-117/D-118 remain binding. The coding profile must not expose `run_command`; no host fallback, Docker/WSL/Crabbox, or implicit sandbox provider selection is allowed.
- Adapter-side Vercel output limits and fake-client tests exist. Live SDK buffering, remote termination, and end-to-end provider acceptance remain unverified and require explicit authorization and credentials.
- The CI workflow requires every mandatory verification job through `ci-pass`. The separate `acceptance gates NOT run by CI` job is informational and does not count as provider acceptance.
- The current Git tree contains 424 tracked files. The complete file-by-file and cross-folder audit is not finished. The 2026-11-07 file manifest is a historical inventory, not current review evidence.
- D-119 remains binding: one SQLite DB per project, supported local filesystems only, durable history retained indefinitely by default, and workspace resume only after lease expiry, explicit ownership acquisition, and provider-validated recovery.

## Historical SQLite Phase 2 snapshot (superseded by the unified status above)



- Current main baseline: `75574f337707460340bd2877c4a9b5a26ddaaef0`. PR #134 (independent-process SQLite rate-limit and lease tests) and PR #135 (stable rate-limit policies and bounded lease history) are merged.
- PR #135 head CI run #899 passed all mandatory jobs, including Ubuntu and Windows on Node 20.19.0 and 22.12.0. Its Vercel deployment check failed separately and is not GitHub Actions CI.
- PR #134 run #896 failed on Windows Node 20 during `npm test`; Ubuntu Node 20/22 and Windows Node 22 passed. The PR was merged, but this failure remains an unresolved cross-platform test defect. Do not describe cross-process acceptance as fully green until it is reproduced, fixed, and rerun.
- SQLite now includes shared session/day budget reservations, shared rate-limit windows/concurrency permits, fenced resource leases, stable rate-limit policy rows, and terminal lease-history cleanup that preserves fencing counters.
- Still open in Phase 2: investigate and fix the Windows Node 20 process-test failure; migrate legacy `Budgets.statePath` JSON counters without loss or double counting; add shared task-scope budget reservations with an explicit task identity; test complete LLMService shared-budget/rate-limit integration and migration/recovery behavior.
- Phase 3 indexed memory/retrieval, paging, quotas, and resumable reindex remain open. Phase 4 task-scoped workspace lifecycle/transfer/result synchronization remains open. Live Vercel acceptance, S6/S7, and the full file-by-file audit remain separate open gates. `COMMAND_TOOL` remains disabled; D-110/D-117/D-118/D-119 remain binding.


Updated 2026-11-20, main `71499dea7af36995a8e7e636a88d196c8e89002f`. PRs #128-130 are merged. PR #130 integrates shared session/day hard reservations into the model-call path; its PR-head CI run #881 passed. The merge commit's combined status currently reports a failed Vercel deployment context, which is separate from GitHub Actions CI. This file records the current implementation state and binding project constraints. The active implementation order is in [ROADMAP.md](ROADMAP.md), architecture choices are in [decisions.md](decisions.md), and detailed audit findings are in [CODEBASE-AUDIT-CHECKLIST.md](CODEBASE-AUDIT-CHECKLIST.md).

## 2026-11-20 current main status

- Current main baseline: `71499dea7af36995a8e7e636a88d196c8e89002f` (merge commit for PR #130). PR #128 merged the SQLite transaction/migration foundation; PR #129 merged the cross-process budget reservation store; PR #130 integrated shared session/day hard reservations into `BudgetGate`/`LLMService`. PR-head CI run #881 completed successfully. The merge commit's combined status currently reports a failed Vercel deployment context; this is not a GitHub Actions test result. The acceptance-gates job is a workflow status, not live-provider acceptance.
- PRs #113-130 are merged. PR #125 completes Markdown consolidation; PR #126 adds Vercel SIGTERM-at-cap handling; PR #127 reconciles the Vercel merge state; PR #128 adds the SQLite transaction/migration foundation. Earlier PRs add retrieval collection ownership and safer replacement, strict aggregate CI and full dependency auditing, bounded session/semantic/episodic queues, fail-closed D-117 smoke paths, bounded tool-output serialization, and batched semantic reindex. PR #129 merged the SQLite budget store; PR #130 integrated shared session/day hard reservations into `BudgetGate`/`LLMService`.
- PR #126 sends SIGTERM through `Command.kill()` when either Vercel stream exceeds its cap, then drains until the SDK iterator settles. Its fake-client tests verify the kill request, not remote process-tree termination or SDK-internal buffering. Live Vercel acceptance remains open; stale PR #123 was closed as superseded.
- Session-log append queues are bounded at 1024 outstanding operations per session; completed queue entries are released and the sequence cache is capped at 256. A validated tail cursor avoids full scans for same-process JSONL appends, but cursor invalidation after restart or external-process writes can still trigger a full scan.
- Semantic operations are bounded at 256 outstanding operations per service. Persistent episodic writes are bounded at 1024 outstanding operations per store. These limits do not replace D-119's shared SQLite backend, indexed episode identity, durable-history paging, or retention policy.
- Tool output for plain objects/arrays is serialized incrementally with a character cap plus 10,000-node and 32-level limits. Vercel stdout/stderr capture uses the SDK async logs iterator and bounded per-stream UTF-8 buffers. PR #126 sends SIGTERM when either stream exceeds its cap and continues draining until the iterator settles. Live SDK internal buffering and remote termination acceptance remain open.
- D-117 host execution paths in `smoke-coding.ts`, `smoke-phase2.ts`, and `run-logged.mjs` now fail closed. No host subprocess, generated-code execution, or local fallback was used.
- Semantic fact-array paging and resumable reindex remain open despite bounded 64-fact embedding/upsert batches. Shared rate-limit/concurrency reservations, workspace lease metadata and task-scoped transfer/result synchronization, provider lifecycle acceptance, live Vercel execution, S6, and S7 remain open. `COMMAND_TOOL` remains disabled. D-110/D-117/D-118/D-119 remain binding.

## 2026-11-14 open architecture work and streaming follow-up

- Current main baseline: 74ae26a6273ff0fd2267e6d2ebf4b78df72bc9d1. The checkout for this session is detached at this commit.
- The Vercel SDK @vercel/sandbox@3.9.1 supports detached commands with an async Command.logs() iterator. The adapter now consumes that iterator and retains at most maxOutputBytes per stream, preserving complete UTF-8 code points and adding a truncation marker.
- Focused fake-client coverage now exercises independent stream caps and a multi-byte UTF-8 boundary. This is adapter acceptance only, not live Vercel acceptance.
- Live Vercel execution remains blocked: this sandbox has no Vercel credentials in its environment, and its network allow-list intentionally excludes Vercel control-plane hosts. No egress consent or allow-list change was made.
- Cross-process SQLite reservation acceptance remains blocked because this main commit has no SQLite runtime/provider implementation. The existing reservation benchmark is a negative baseline: at a daily hard limit of one, 2/4/8 independent processes accept 2/4/8 reservations, respectively. It does not demonstrate a transactional shared backend.
- Task-scoped workspace acceptance remains blocked because only type contracts and design rules exist. Workspace lifecycle, capability enforcement, transfer, synchronization, and recovery are not implemented. COMMAND_TOOL remains disabled under D-118.
- Architecture benchmarks were rerun on Node 22.23.5, Linux x64, 2 vCPUs. Session-log append at 100k events: p50 120.151 ms / p95 125.015 ms. Episodic duplicate check at 100k: p50 329.936 ms / p95 348.579 ms. Selective episode query: p50 183.223 ms / p95 192.947 ms.
- Retrieval indexing: 1,740 chunks, p50 548.634 ms / p95 617.717 ms, 7 embedding calls, 512-chunk groups; total prepared chunks remain in memory. Semantic reindex: 2,000 facts, 64-item embedding batches; source facts remain loaded as a full array and vector-upsert paging still needs review.
- Streaming output benchmark: fake SDK emitted 99k, 100k, 1m, and 8m characters per stream in 64 KiB chunks. At 1m and 8m, retained output was 100,038 bytes per stream including the truncation marker. At 8m, p50 25.761 ms / p95 38.410 ms. RSS is process-wide and sampled, not a strict peak-memory proof.
- Full file-by-file audit is explicitly excluded from this closeout request and remains open.

## Binding decisions

| Decision | Current rule |
|---|---|
| D-110 | S0 / Docker, WSL, Crabbox is PERMANENT-HOLD. S1 is deferred. No probes, retries, diagnostics, or workarounds. |
| D-117 | Development commands may run only in an explicitly selected remote cloud sandbox. No host/local fallback. |
| D-118 | Vercel Sandbox is the first cloud provider. Provider selection is not integration or acceptance. |
| D-119 | SQLite is the first shared transactional backend behind domain interfaces; add capability-based task workspaces alongside the one-shot API; separate durable history from bounded searchable memory; preserve public APIs, providers, and persisted formats. Initial policy: multi-process/single-host only on supported local filesystems, one database per project, no automatic durable-history deletion, and crash resume only after lease expiry, explicit ownership, and provider-validated recovery. |
| D-116 D3 / D-109 | Three demo sessions are qualitative. Scoring requires 10+ genuine sessions (20+ if available), with owner-authored good/bad labels committed and hashed before scoring. |
| D-115 | Research prototype only. No package, release, hosted distribution, or model-weight distribution. |
| D-114 | Qwen 7B artifact work is excluded. |

## Implementation status

| Area | State | Boundary |
|---|---|---|
| Core harness, profiles, tools, policy gates, retrieval, memory, orchestrator | Implemented; CI-tested | CI does not establish live model quality or external acceptance. |
| Sandbox service and provider contract | Implemented | Provider presence is not live execution proof. |
| Vercel Sandbox adapter | Implemented; fake-client tested | Non-persistent, deny-all, argv-only execution with cleanup attempt. Not live-verified. |
| Workspace transfer and result synchronization | Not implemented | No project snapshot transfer or conflict-safe result application. |
| Provider lifecycle audit | Incomplete | Must capture request, lease, command, timeout/cancel, cleanup, and failures. |
| Coding profile command tool | Disabled | Do not enable `run_command` until workspace transfer, result sync, lifecycle audit, and policy integration are accepted. |
| Shared-state SQLite provider | Budget path integrated in PR #130 | `SQLiteDatabase` and `SQLiteBudgetReservationStore` are merged. PR #130 wires shared session/day hard reservations into `BudgetGate`/`LLMService` and enables them in the coding profile. Rate-limit windows, concurrency permits, workspace leases, and legacy `statePath` migration remain open. |
| Architecture contracts | Contracts merged via PR #94; SQLite foundation/store merged via PRs #128-129 | Backend-neutral contracts and migration specification are implemented. PR #130 wires `SQLiteBudgetReservationStore` into `BudgetGate`/`LLMService` for session/day hard limits. Rate-limit windows, concurrency permits, task scope, and workspace leases remain open. Four D-119 policy choices approved. Session-log/episodic baselines captured by PR #95 and Windows measurements by PR #97. Independent-process budget reservation baseline captured by PR #99; it confirms current cross-process oversubscription. Deterministic indexing baseline captured in CI run #749: 31 files, 1,740 chunks, including one 540-chunk file; p50 306.759 ms and median observed RSS delta 24,248,320 bytes. Semantic-reindex pre-batching baseline captured in CI run #752: 2,000 facts, 32 embedding requests, one 2,000-vector upsert; p50 78.332 ms and median observed RSS delta 5,005,312 bytes. PR #121 adds 64-fact embedding and vector-upsert batches; CI run #43757666162 measured 32 upserts for 2,000 facts, p50 193.104 ms, p50 observed RSS delta 1,941,504 bytes, and a 67,715,072-byte maximum across three samples. The full fact array remains loaded and reindex is not resumable. Output capture/truncation baseline captured in CI run #759 (99k/100k/1M/8M characters per stream). At 8 MB per stream, p50 adapter time was 24.942 ms and median observed RSS delta was 16,011,264 bytes; returned output was 100,038 bytes per stream including the marker. Vercel now uses the SDK async logs iterator with bounded per-stream capture; live SDK internal buffering and cancel-at-cap are not yet accepted. |
| Memory scaling changes | Partially implemented | Queue growth and selected caches are bounded by PRs #115-117. AUD-007/008 history scans, AUD-014 retention/paging, and AUD-025 resumable semantic reindex remain open. |
| Streaming output enforcement | Partially implemented | Vercel uses async SDK logs, bounded per-stream capture, and SIGTERM at the cap; generic tool serialization is bounded by PR #119. Live SDK buffering and remote termination acceptance remain open. |

## Acceptance state

| Gate | State | Required evidence |
|---|---|---|
| S0 | PERMANENT-HOLD | No further work under D-110. |
| S1 | DEFERRED | Depends on S0. |
| S3 | CLOSED (D-111) | File-tool/policy acceptance only. No sandbox acceptance implied. |
| S4 | OPEN, CLOUD-ONLY PLAN | Complete governed Vercel workflow with live evidence. Not passed. |
| S5 / ENG-04 | OUT OF SCOPE (D-115) | Reopen only if distribution is approved. |
| S6 | OPEN | D-109 genuine-session and owner-label requirements. |
| S7 | OPEN / RECONCILE | Reconcile historical embedding/poisoning evidence with current main; rerun only missing or stale checks. |
| R3 demo | NOT STARTED | Three qualitative sessions, reviewed summary, measured cold start, Windows quickstart, and demo script. |

## CI and merge status

- PR #93, `audit/full-codebase-review-2026-11`, merged on 2026-11-14 as `8ee08673bd03b8548c44612093b447fadb03ce26`.
- PR #97, `audit/windows-baselines-undici-fix-2026-11`, merged on 2026-11-14 as `5aaee0dacdaace04959db508260a84590e941a0c`. It records Windows x64 / Node v22.18.0 session-log and episodic-memory baselines and pins the nested `guarded-fetch` Undici dependency to 7.30.2; the generated license inventory is synchronized.
- PR #98, `docs/phase1-closeout-sync-2026-11`, merged on 2026-11-14 as `9e508b472b60a561c8e197cdea27813269833011`, synchronizes the approved D-119 policy and Windows baseline status.\n- PR #102, skill symlink escape hardening, merged on 2026-11-14 as `082e83629ea20ead62e001cf27357bd4952fd6a5`; CI run #777 passed all OS/Node jobs and `ci-pass`.\n- PR #103, semantic vector write-order hardening, merged on 2026-11-14 as `0bb27968955b218c5ea188f35b3d0939623a32cb`; follow-up CI run #780 passed all OS/Node jobs and `ci-pass`.
- CI run #724 on PR head `5741d23058dca0dc0112810e6c35fa87a47e8d0f` passed: Ubuntu and Windows on Node 20.19.0 and 22.12.0, typecheck, lint, full tests, docs/component drift, secret scan, dependency audit, license inventory, and `ci-pass`.
- The green run verifies the PR head. It is not a live sandbox/model acceptance result.
- Phase 0 is complete. Phase 1 contracts and D-119 policy decisions merged in PR #94. Initial numeric baselines merged in PR #95; Windows baselines merged in PR #97; the independent-process reservation baseline was captured in PR #99 (CI run #744). Reservation measurements in CI run #744 confirm oversubscription in the current process-local implementation. Numeric output capture baseline is recorded; true bounded streaming requires a provider contract change and remains an open architecture limitation.

## D-119 approved deployment and operating policy

The four owner decisions are approved and binding for the initial implementation:

1. **Topology:** multiple local processes on one host, using a supported local filesystem. Multi-machine shared state and arbitrary network filesystems are unsupported.
2. **Database ownership:** one SQLite database per project.
3. **Durable history:** retain indefinitely by default. No automatic deletion. A retention or deletion workflow requires a separate approved policy.
4. **Crash recovery:** resume only after lease expiry, explicit acquisition of ownership, and provider-validated recovery. Otherwise create a fresh workspace.

These constraints must be enforced in the Phase 2 design and tests. Changing them requires a new decision record and migration review.

## Confirmed architecture findings and remaining work

| Findings | Required work |
|---|---|
| AUD-007, AUD-008 | Tail cursor reduces same-process session-log scans; episodic writes are bounded. Remove remaining external-change/full-history scans and add indexed episode identity lookup and paging. |
| AUD-014, AUD-025 | Queue bounds and 64-fact semantic embedding/vector-upsert batches are implemented. Add durable-history paging, searchable-memory quotas, paged fact loading, and resumable semantic reindexing. |
| AUD-015, AUD-044 | PR #130 wires shared budget reservations into `BudgetGate`/`LLMService`; migrate rate-limit windows and concurrency permits to shared transactions. |
| AUD-016 | Collection ownership and safer replacement are implemented in PR #113. Bound large-file indexing memory and evaluate vector-search scaling. |

| AUD-023 | Main has bounded Vercel log capture and sends SIGTERM at the cap, then drains until the SDK iterator settles. Live SDK internal buffering and remote process-tree termination remain unverified. |
| AUD-039 | Add task-scoped workspace lifecycle, capabilities, leases, transfer, and result synchronization. |
| AUD-048 | Fixed in main via PR #101: session-log files, locks, and listing reject symlinked parent directories; expanded head passed CI run #768. |
| AUD-049 | Fixed in main via PR #101: compaction ledger no-follow reads, parent validation, and unique exclusive temp-file replacement; CI run #768 passed. |
| AUD-050 | Fixed in PR #102, merged as `082e83629ea20ead62e001cf27357bd4952fd6a5`; CI run #777 passed all OS/Node jobs and `ci-pass`. |
| AUD-051 | Fixed in PR #103, merged as `0bb27968955b218c5ea188f35b3d0939623a32cb`; CI run #780 passed all OS/Node jobs and `ci-pass`. Semantic vector writes now verify the current fact version under the shared lock; delayed removals cannot delete replacements. |
| Audit remainder | Complete the file-by-file audit and verify each checklist status against code and tests. |

AUD-021 is fixed in main: late sandbox creation is awaited, cleanup is confirmed before cancellation returns, and cleanup failure is surfaced by the adapter. The command tool fails the task when `released` is false. AUD-048 and AUD-049 are fixed in main through PR #101; the expanded head passed CI run #768 and the final documentation-only head passed run #773. AUD-050 is fixed in main through PR #102 (run #777). AUD-051 is fixed in main through PR #103 (run #780). PR #113 fixes collection ownership and safer replacement; PR #114 fixes aggregate CI gating and audits dev dependencies; PRs #115-117 bound memory queues/caches; PR #118 disables host execution paths under D-117; PR #119 bounds tool-output serialization.

Withdrawn findings AUD-009, AUD-022, and AUD-027 remain withdrawn unless new evidence changes the conclusion.

## Security boundaries

- No Docker, WSL, Crabbox, host command probes, local execution fallback, or host-backed project search in the coding profile.
- No automatic sandbox provider selection.
- No `run_command` exposure in the coding profile.
- Keep model-provider and sandbox-provider consent separate. Sandbox network access remains deny-all by default.
- Fake-client tests and CI do not count as live S4 acceptance.


## Phase 4 workspace transfer update — 2026-12-02

PR #218 now implements the ephemeral checkpoint restore lifecycle and loops 13-15: exact-fence orphan operation-sandbox reconciliation (DBG-202), validated full snapshot upload into empty checkpoints (DBG-203), and conflict-safe incremental create/modify/delete apply with final-tree verification and checkpoint CAS (DBG-204). Regression tests are committed. The latest branch head has no GitHub Actions workflow runs; do not count the implementation as CI-verified. Loop 16 staging cleanup/restart reconciliation, cross-process concurrency/stale-fence acceptance, full audit, and live Vercel acceptance remain pending. Vercel preview build-rate-limit status is not test evidence. Keep `COMMAND_TOOL` disabled and run live Vercel acceptance only after all other work.

## 2026-12-01 snapshot retention design blocker

The current Vercel workspace creation policy retains only the newest snapshot (`keepLastSnapshots.count = 1`) and deletes evicted snapshots. Since the provider snapshots after operations, older snapshot IDs cannot safely remain referenced by durable Harness manifests. The client adapter also lacks a snapshot-source creation surface. Upstream SDK documentation confirms support for creating from a specific snapshot, selecting `currentSnapshotId`, and configurable retention. Before transfer methods are wired, define bounded retention and cleanup together with the snapshot metadata quota, then add snapshot-source restore and expiry/eviction tests. See DBG-181. No live Vercel call was made.

## 2026-12-01 transfer path-policy consistency follow-up

PR #217 now rejects ASCII control characters in both metadata enumeration paths, matching the guest reader's path validation. Newline, tab, and DEL regression cases were added. This closes an enumerate-then-fail inconsistency; full CI for the follow-up is pending. Snapshot/hash generation, aggregate quotas, provider wiring, diff collection, atomic apply/recovery, and live Vercel acceptance remain open.
