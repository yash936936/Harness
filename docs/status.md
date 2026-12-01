## 2026-12-01 PR #215 full CI verification

- CI #1672 (`46596498199`) passed all 10 mandatory jobs: Ubuntu/Windows Node 20.19.0 and 22.12.0, docs/failure-ledger checks, dependency/security, licenses, architecture benchmark, and `ci-pass`.
- Windows Node 20 ran 1,445 tests successfully (29 skipped). The corrected semantic compaction regression completed in 19.462 seconds with 600 writes, a 64-character suffix, explicit compaction assertion, exact durable-event count, and restart recovery.
- The production-default 100,000-fact reindex benchmark used batch size 256 and 64-text embedding requests: elapsed p50/p95 55.482/56.072 s; sampled RSS-delta p50/p95 196,923,392/198,684,672 B; 1,563 embedding requests and 391 vector upserts, maximum upsert 256.
- Failure-ledger generation and docs checks passed. No local command or live provider execution was run.

## 2026-12-01 PR #215 final Windows compaction and ledger corrections

- Final compaction regression fixture: 600 writes with a 64-character suffix, explicit `compactSidecar()` invocation assertion, fewer than 600 sidecar rows, exactly 600 durable events, and restart recovery of revision 599. The test timeout is 120 seconds.
- Corrected stale assertions after the workload change. Fixed failure-ledger status matching so `threshold` is not treated as an explicit `hold`; added tests for ordinary threshold wording and explicit on-hold decisions.
- Fresh full CI is pending. No local test or benchmark was run.

## 2026-12-01 PR #215 Windows Node 20 compaction timeout correction

- CI #1649 (`46594932469`) failed only on Windows Node 20.19.0: the 1,200-write semantic sidecar compaction test exceeded its 60-second timeout. The remaining 1,442 tests passed; cleanup also reported `ENOTEMPTY` after the timed-out writer.
- Ported the proven PR #211 fixture correction: 900 writes with a 24-character revision suffix, an explicit `compactSidecar()` spy assertion, 900 durable event assertions, a compacted sidecar ceiling, and restart recovery of revision 899. No production code changed.
- Fresh full CI is pending. No local test or benchmark was run.

## 2026-12-01 PR #215 production default verified

- CI #1644 passed all 10 jobs, including the fresh architecture benchmark and all four Ubuntu/Windows Node 20/22 verification jobs.
- The benchmark exercised the production default of 256 rather than passing a reindexBatchSize override. The regression test also verified the persistent page size.
- Production-default 100k-fact metrics: p50/p95 elapsed 56.376/56.398 s; p50/p95 sampled RSS delta 200,933,376/203,481,088 B; 391 vector upserts.
- Compared with 64-row baseline CI #1581, this is approximately 56% lower p50 elapsed time and 77.7% lower p50 sampled RSS delta. Earlier explicit-256 experiment #1603 was faster at 34.056 s p50; separate CI runs varied in elapsed time, so use #1644 as the conservative production figure.
- No local command or benchmark was run.

## 2026-12-01 PR #215 Windows test follow-up

CI #1635 passed Ubuntu Node 20/22 and Windows Node 22, but Windows Node 20 timed out one Git provenance test at 5.048 seconds while creating a temporary committed-label fixture. The other 1,442 tests passed. The affected test file now allows 30 seconds (60 seconds for hooks) without changing assertions. Fresh CI is pending.

## 2026-12-01 PR #215 production-default test correction

The first production-default CI run exposed a bad test assumption: the small test store can use the non-persistent iterator path, which does not call `SemanticFactStore.page()`. The test now checks the configured `reindexBatchSize` directly and runs a successful reindex. The 100k architecture benchmark independently asserts the default reindex batch produces a maximum vector-upsert batch of 256. Fresh CI is pending. No production code change was required for this correction.

## 2026-12-01 semantic reindex batch-size experiment passed

- CI #1603 on the 100,000-fact workload measured `reindexBatchSize=256`; embedding inputs were still internally chunked to at most 64 texts.
- Compared with the 64-row baseline in CI #1581, p50 elapsed time fell from 128.245 s to 34.056 s and p50 sampled RSS delta fell from 902,221,824 B to 193,249,280 B. p95 elapsed time fell from 128.626 s to 34.972 s; p95 RSS delta fell from 904,548,352 B to 194,736,128 B.
- Vector upsert calls fell from 1,563 to 391 per sample. The end-to-end batch-size comparison passed all 10 CI jobs. It changes page size, upsert rows, and page/lock/checkpoint frequency together; it does not isolate the upsert-size contribution.
- Production `MemorySemantic.reindexBatchSize` default is changed from 64 to 256. The benchmark now exercises the default instead of overriding it, and a focused test asserts the configured default reindex batch size. Fresh full CI is pending.
- No local command or benchmark was run.

## 2026-12-01 semantic reindex memory baseline and batch-size experiment

- CI run #1581 measured the 100,000-fact workload on Ubuntu x64 / Node 22.12.0. Reindex elapsed p50/p95: 128.245/128.626 s; throughput: 779.8/783.6 facts/s; sampled RSS delta: 902,221,824/904,548,352 bytes.
- The run used 64-row vector upserts, 1,563 calls per sample, and real LanceDB with deterministic 64-dimensional hashing embeddings.
- The separate 256-row experiment changed `MemorySemantic.reindexBatchSize`, which changes page size, vector-upsert rows, and checkpoint frequency together. The embedding service still capped each provider request at 64 texts. Production defaults were unchanged until the comparison passed CI #1603.
- The source-page stage also performs about 100,000 bounded no-follow range reads. It shows high cumulative positive allocation but negative net heap change; this is churn, not evidence of retained memory.
- No local commands or benchmarks were run.

## 2026-12-01 stage-level semantic reindex profiling CI validation

- PR #209 head `51bcd514f644e41c3059e4b49d278c930c40f7d6` passed all 10 mandatory jobs in run [#1569](https://github.com/yash936936/Harness/actions/runs/46586623560), including all four Ubuntu/Windows Node 20.19.0/22.12.0 verification jobs, docs, security/dependencies, license inventory, architecture baseline, and `ci-pass`.
- DBG-166 stage instrumentation and DBG-168 stack-balance assertions are now CI-validated. The architecture benchmark writes its JSON report to the GitHub Actions step summary. The connector evidence confirms successful step completion but does not expose that summary payload; no stage-specific memory figures are claimed in this record.
- Loop 3 remains in progress. Inspect the summary's three fresh-process samples, attribute RSS/V8 heap/external/ArrayBuffer peaks, then choose a targeted optimization. Concurrent-reader rebuild stress and crash/restart failure injection remain open.
- PR #209 remains open and unmerged. No local command, host execution, or live Vercel acceptance was performed.

---

## 2026-12-01 semantic reindex profiling instrumentation

- DBG-166 adds stage-level memory attribution to the 100,000-fact architecture benchmark: legacy migration, semantic index loading/rebuild, source-page reads, embedding, vector upsert, and reindex core are measured separately.
- The report now records stage start baselines and RSS, V8 heap, external-memory, and ArrayBuffer peaks/deltas. The benchmark explicitly configures `maxFacts: 100_000`.
- The instrumentation is committed on PR #209. Fresh CI must validate the wrappers and report schema before any new stage-level conclusion is drawn. No local benchmark or host command was run.

---

## 2026-12-01 PR #209 full CI closeout and repeat reindex evidence

- PR #209 merge-ref run #1548 (`46583961516`) passed all 10 mandatory jobs: Ubuntu/Windows Node 20.19.0 and 22.12.0, typecheck, lint, full tests, docs/component drift, generated failure-ledger validation, secrets/dependencies, license inventory, architecture baseline, and aggregate `ci-pass`. The informational acceptance job did not run Vercel acceptance.
- The dependency fix for GHSA-ghv9-86vm-4v8m pins `cross-spawn@7.1.0`. The run's secrets/dependencies job completed `npm ci` and `npm audit --audit-level=high` with 0 vulnerabilities. The generated failure ledger matches the event log and its generator output.
- The fresh-process 100,000-fact reindex benchmark repeated the high RSS peak. Run #1548's three workers started at 252,174,336, 252,469,248, and 260,653,056 bytes and peaked at 1,152,126,976, 1,152,344,064, and 1,182,289,920 bytes. Elapsed p50/p95 was 71,394.546/71,591.525 ms; throughput 1,400.7/1,423.1 facts/s; sampled RSS-delta p50/p95 899,952,640/921,636,864 bytes. Run #1528 independently showed a similar roughly 900 MB RSS increase but took about 126.6 seconds. Do not infer a speed improvement across runs. Three samples and 5 ms RSS sampling do not establish a stable tail or true peak.
- Loop 3 remains open for allocation attribution/reduction, semantic metadata-scan review, concurrent-reader rebuild stress, and crash/restart failure injection. The high memory peak is repeatable, not evidence of a leak.
- AUD-064/065 host-side benchmark/test runners are disabled under D-117 and their regressions passed in this run. DBG-165 traces the D-109 label provenance helper's Git subprocess calls to the owner-invoked `eval-calibrate.ts` path; `docs/evidence/EVAL-10.md` requires execution only inside an explicitly selected remote cloud sandbox. The script does not attest its environment. The complete dynamic/import/downstream execution-reachability audit remains open.
- PR #209 remains open and unmerged. Vercel's separate deployment status remains rate-limited; no live Vercel acceptance is claimed.

---

## 2026-12-01 dependency advisory remediation

- Run #1535 (`46582603790`) exposed GHSA-ghv9-86vm-4v8m in `cross-spawn@7.0.6`. PR #209 pins `cross-spawn@7.1.0` through npm overrides and updates the lockfile tarball and integrity.
- Run #1539 (`46582864397`) verified `npm ci` and `npm audit --audit-level=high` in the secrets/dependencies job; both reported 0 vulnerabilities. The same run's docs job failed because `docs/FAILURE-LEDGER.md` was stale after the dependency resolution event. The ledger has been regenerated from `docs/logs/events.jsonl`; a fresh full CI run is required.
- PR #209 remains open and unmerged. Do not call the dependency fix fully CI-verified until the regenerated ledger and complete platform matrix pass.

---

## 2026-12-01 fresh-process semantic reindex result and CI closeout

- PR #209 merge-ref GitHub Actions run #1528 (`46573022719`) passed all 10 mandatory jobs: Ubuntu/Windows Node 20.19.0 and 22.12.0, full typecheck/lint/tests, docs/component drift, failure-ledger validation, secrets/dependencies, license inventory, architecture performance baseline, and aggregate `ci-pass`.
- DBG-159's three 100,000-fact semantic reindex samples each ran in a fresh child process. Elapsed p50/p95 was 126,587.027/126,685.025 ms; throughput was 790.0/794.6 facts/s; sampled RSS-delta p50/p95 was 904,142,848/905,490,432 bytes. The three workers started at 256,540,672, 251,355,136, and 258,228,224 bytes RSS and peaked at 1,152,012,288, 1,156,845,568, and 1,162,371,072 bytes. Each indexed 100,000 facts/vectors in 1,563 embedding requests and 1,563 vector upserts, with batches capped at 64. Fresh-process isolation removes cross-sample RSS carryover; the high peak is repeatable, not proof of a leak. RSS is sampled every 5 ms and can miss short-lived peaks; three samples are not a stable tail estimate.
- Loop 3 remains open. Next work is allocation attribution and reduction, semantic metadata-scan review, concurrent-reader rebuild stress, and crash/restart failure injection. Do not claim constant-memory reindexing.
- AUD-064/065 disable the standalone Tauri benchmark and Windows paused-lock test runner that previously executed host commands. Their D-117 regressions passed in this run. The complete dynamic/import/downstream execution-reachability audit remains open.
- PR #209 remains open and unmerged. Vercel's separate deployment status is rate-limited; this is not a GitHub CI failure and no live Vercel acceptance is claimed.

---

## 2026-12-01 quota reindex evidence and CI closeout

- PR #209 code head passed all 10 mandatory jobs in GitHub Actions run #1493 (`46561721726`): Ubuntu/Windows Node 20.19.0/22.12.0, typecheck, lint, full tests, docs/component drift, generated failure-ledger validation, secrets/dependencies, license inventory, architecture baseline, and aggregate `ci-pass`. Subsequent documentation-only commits synchronized the failure resolution and regenerated ledger; fresh full CI is required for the latest head. Use the current Actions run for exact status.
- DBG-156's 100,000-fact semantic reindex benchmark completed in run #1493. Three samples measured elapsed p50/p95 98,243/100,138 ms, throughput 1,017.9/1,032.1 facts/s, and sampled RSS delta p50/max 65.7/892.3 MB. Each sample indexed 100,000 vectors using 1,563 embedding/upsert batches of 64. Event log 34.23 MB, identity index 18.92 MB, manifest 58 bytes, checkpoint 0 bytes after completion. Sample 0 peaked at 1.166 GB RSS from 273 MB; samples 1/2 started around 1.21/1.24 GB and added 59/66 MB. Investigate retained RSS with fresh-process samples; this does not establish a leak or constant-memory behavior.
- DBG-157's stale test fixture reference is resolved: the profile rejection test now uses a harmless literal configuration, and all four Ubuntu/Windows Node 20/22 test matrices passed in #1493. The failure event is paired with a resolution event; the generated failure ledger must be refreshed from the event log before the next full docs check.
- PR #212 passed all 10 mandatory jobs in run #1458 (`46559362976`). PR #213 passed all 10 mandatory jobs in run #1464 (`46559607614`), including the corrected deterministic fixture timing description and resolved P2 review.
- PR #209's D-117 audit disables the optional `HARNESS_ROUTER_CMD` host-executable route under DBG-155/AUD-063. The full D-110/D-117 reachability audit remains open.
- Phase 4 remains incomplete: provider-backed byte reads/uploads, durable snapshot-manifest mapping in the provider, named restore, staged conflict-safe apply, rollback, and interrupted-transfer recovery remain pending. Live Vercel acceptance stays deferred until non-live work is complete and owner egress/credentials are authorized.

---

## 2026-12-01 run script.md continuation

- Baseline: main `f10b42d431d1def70272ffd543945ea078340f48`. PR #209 remains the active audit branch and is not merged.
- PR #212 latest head `212a77b33c1ca5918145b530295cc4cf2e9f0fad` passed all 10 mandatory CI jobs in run #46559362976. Its bounded workspace enumeration changes are verified by Ubuntu/Windows Node 20.19.0/22.12.0, docs, security/dependencies, licenses, architecture baseline, and `ci-pass`.
- PR #213 latest head `e309be552653de3a015a0b86d39e18fa6e8c566a` passed all 10 mandatory CI jobs in run #46559607614. Review P2 timing metadata was corrected to describe deterministic fixture selection rather than ripgrep, documented as DBG-154, and the review thread was resolved.
- PR #209's D-117 audit now disables the optional `HARNESS_ROUTER_CMD` host-executable route: `scripts/eval-router.ts` rejects the setting, `scripts/router-command-backend.ts` is a fail-closed stub, and tests no longer spawn the fake router. DBG-155/AUD-063 record the finding and correction.
- DBG-156 raises the semantic reindex benchmark from 2,000 to 100,000 facts for three samples. Run #1482 failed typecheck because a remaining profile rejection test referenced the removed `FAKE` fixture. DBG-157 records the correction at `89cd79939f0f6169be32c76a99730c4892adad46`. The architecture job had not completed before the run was superseded; no 100k-fact reindex result is claimed.
- The latest PR #209 branch commits synchronize debug history, event log, build plan, state, audit checklist, and router component documentation. Fresh full CI remains required for the latest head. A generated failure-ledger refresh is also required after the recorded CI failure; do not hand-edit the ledger.
- Phase 4 still lacks provider-backed bounded byte transfer, durable snapshot-manifest mapping in the provider, staged conflict-safe apply, rollback, and interrupted-transfer recovery. Live Vercel acceptance remains deferred and owner-authorized. Keep `COMMAND_TOOL` disabled.

---

## 2026-12-01 PR #209 Windows path validation correction

- Run #46552513066 exposed a Windows Node 22.12.0 test mismatch: literal `..` was treated as a trailing-dot filename before root confinement. The path was rejected, but the test expected the outside-project refusal.
- Commit `936c623d938592acf741eed169643f39954f27ff` exempts only exact `.` and `..` segments from the Windows trailing-dot check. Canonical resolution still blocks traversal; other Windows-invalid path aliases remain rejected.
- Latest head passed all 10 CI jobs in [run #46553015006](https://github.com/yash936936/Harness/actions/runs/46553015006), including Ubuntu/Windows Node 20.19.0/22.12.0 and `ci-pass`. The failure is recorded and resolved in the event stream and generated ledger. See DBG-150.

---

## 2026-12-01 PR #209 filesystem security loop verified

- Latest branch head `936c623d938592acf741eed169643f39954f27ff` passed GitHub Actions run [#46553015006](https://github.com/yash936936/Harness/actions/runs/46553015006). All 10 jobs passed: Ubuntu/Windows Node 20.19.0 and 22.12.0, typecheck, lint, full tests, docs/component drift, secrets/dependencies, license inventory, architecture baseline, and `ci-pass`.
- Same-process same-path writes now serialize across `LocalTools` instances; Windows queue keys normalize case. The edit path rechecks parent identity after the asynchronous content comparison and immediately before rename. The unsupported-hard-link fallback and temporary cleanup revalidate parent identity; cleanup refuses redirected paths.
- Regression coverage includes two independent Cordis contexts editing the same original file and a directory-swap attack during the exclusive-create fallback. The symlink-specific fallback test is skipped on Windows where symlink privileges may be unavailable.
- Residual limits remain explicit: no cross-process write lock/CAS was added, and a narrow same-user directory replacement race remains between the final identity check and filesystem syscall. Changed-directory cleanup may leave a temporary file rather than risk deleting outside the project. See DBG-148 and DBG-150.
- Live Vercel acceptance remains deferred until the other implementation and audit loops are complete. The CI acceptance job is informational and did not run Vercel.

---

## 2026-12-01 D-117 static audit correction

- Disabled `scripts/diagnose-windows-env.cjs`, which still invoked `child_process.spawnSync()` on the host despite its historical result already being documented. Added a regression to `test/d117-host-execution-boundary.test.ts` asserting that the script cannot launch a process.
- This closes that obsolete diagnostic entrypoint only. The evaluation-only router backend, evaluation provenance Git helper, desktop benchmark scripts, test runners, and generic Subprocess bundle still require distinct reachability/authorization dispositions. No host process was executed.

---

## 2026-12-01 PR #209 latest-head CI verification

- Branch head `dfb453f85064ce52b3dfcd6172a53c9f41ef42d6` passed GitHub Actions run #1286 (`46540620068`). All 10 jobs succeeded: Ubuntu/Windows Node 20.19.0 and 22.12.0, docs/component drift, failure-ledger validation, secrets/dependencies, license inventory, architecture performance baseline, aggregate `ci-pass`, and the informational acceptance job.
- The acceptance job explicitly did not run live Vercel checks. No live provider acceptance is claimed.
- PR #209 remains open and unmerged. The filesystem TOCTOU residual and broader audit scope remain open.

---

## 2026-12-01 current-head verification and security trace

- PR #209 current head `0fef329b819582227a7cac42ea2e02ab2c3f65b2` passed GitHub Actions run #1279 (`46539115253`), including all Ubuntu/Windows Node 20.19.0/22.12.0 test jobs, typecheck, lint, docs/component drift, failure-ledger validation, secrets/dependencies, license inventory, architecture performance baseline, and `ci-pass`. The informational acceptance job did not run live Vercel acceptance.
- DBG-140 records the bounded cross-folder process-import search. No additional runtime source consumer was identified beyond the generic Subprocess service and held Crabbox adapter, but dynamic loading, build inclusion, downstream construction, and all script/desktop reachability remain unverified.
- PR #209 remains open and unmerged. Its optimistic local edit check is not an OS-level compare-and-swap. Loops 4-6 and 9 remain incomplete; Loop 8 remains owner-authorized only. `COMMAND_TOOL` remains disabled.

---

## 2026-12-01 script audit addendum

- DBG-137 confirms the Vercel workspace provider does not implement `WorkspaceTransferProvider`; metadata enumeration and isolated transfer helpers are not an end-to-end byte-transfer path. The provider also lacks a durable snapshot-store integration and named-snapshot restore contract. Loops 4-5 remain open.
- DBG-138 records a partial D-110/D-117 reachability review: only `src/bundles/subprocess/index.ts` directly imports `child_process` under `src/`; `src/bundles/sandbox-crabbox/index.ts` is the only source consumer found; built-in profiles exclude the service. Scripts, tests, desktop benchmarks, dynamic imports, and downstream construction still require static reachability review. No process or Crabbox command was executed.
- The later documentation/event-log commits are now validated by current-head CI run `46539115253` (#1279), which passed `ci-pass` and the complete Ubuntu/Windows Node 20/22 matrix. The informational acceptance job did not run live Vercel checks.

---

## 2026-12-01 script execution continuation (PR #209)

- PR #209 head `6fc9841774ed676c8649fb90b9463596fe47783f` passed GitHub Actions run `46526361474`. The aggregate `ci-pass` job succeeded. Ubuntu and Windows Node 20.19.0/22.12.0, typecheck, lint, tests, documentation/component drift, failure-ledger validation, secrets/dependencies, license inventory, and architecture performance baseline all passed.
- PR #209 remains open and unmerged. Its filesystem edit conflict handling and 1 MiB JSONL record limit are CI-verified on the configured matrix. They do not eliminate same-user cross-process or hostile directory-replacement TOCTOU races; DBG-133 records that residual risk. The record cap does not bound complete consumer indexes/maps.
- Loop 1: partial implementation verified by PR CI; full filesystem security closeout remains open pending a safe OS-level primitive or explicit residual-risk disposition and broader path/symlink review.
- Loop 2: partial recovery tests exist from PRs #170, #174, #201, and #206; semantic reindex metadata scans and additional restart/failure-injection evidence remain open.
- Loop 3: quotas, retrieval preparation bounds, and the 12 MiB benchmark exist. PR #209's line cap passes CI; large-store and peak-memory bounds remain unproven.
- Loops 4-5: provider-backed byte transfer and safe result synchronization remain unimplemented. Existing metadata enumeration, bounded stdin/base64 helpers, manifest validators, and durable snapshot metadata are building blocks only.
- Loop 6: provider recovery/adoption is fake-client tested. Uncertain remote state reconciliation, cancellation/consent-revoked cleanup, and live provider behavior remain open. D-119 indefinite durable-history retention remains unchanged.
- Loop 7: direct import guards exist; indirect and cross-folder execution reachability audit remains incomplete.
- Loop 8: blocked pending explicit owner authorization for Vercel project egress and credentials. No live provider calls were made.
- Loop 9: final audit/release closeout remains pending. `COMMAND_TOOL` stays disabled under D-118.
- No host development commands, Docker/WSL/Crabbox probes, or unauthorized external actions were run.

---

# Historical status log

## 2026-12-01 task-execution run: filesystem and memory hardening

- Reconciled the active work queue against merged PRs #197-208. PRs #203-205 already implement fake-tested workspace recovery/adoption and durable snapshot metadata; PR #207 adds provider-backed metadata enumeration and transfer stream primitives. Byte transfer and governed apply remain open.
- Opened PR #209 for Loop 1 and the bounded-record part of Loop 3. It revalidates parent directory identity earlier, adds optimistic stale-content checks to `edit_file`, adds a concurrent-edit regression, and imposes a default 1 MiB UTF-8 line limit on `readTextLinesNoFollow`.
- PR #209 includes updates to `docs/debug.md` and component guides. Its current GitHub Actions run is pending; no test or CI pass is claimed.
- Residual risk: portable Node APIs do not provide an OS-level atomic directory-relative compare-and-swap. A hostile same-user process can still race the final check and rename. The local edit change narrows but does not eliminate that risk.
- Next: verify PR #209 CI; then implement provider-backed bounded file-byte transfer and governed result staging/apply, while completing Phase 3 memory/reindex evidence and the D-110/D-117 reachability audit.
- No host commands, Docker/WSL/Crabbox probes, Vercel live calls, or unapproved egress actions were performed.

> This file is a dated implementation history, not the active project status. Use [STATE.md](STATE.md) for verified current state and [ROADMAP.md](ROADMAP.md) for the active completion order.

## 2026-11-21 router host process boundary

- Moved CommandBackend and its process/hash helpers from src/bundles/router/backends.ts into scripts/router-command-backend.ts.
- scripts/eval-router.ts and the dedicated router tests import the evaluation-only adapter directly. The runtime router bundle no longer exports a host-executable backend.
- Added a regression test asserting CommandBackend is absent from the runtime router export surface.
- This does not close the full D-110/D-117 audit: the generic Subprocess service, local retrieval bundles, Crabbox source, other scripts, desktop paths, and downstream construction still need reachability review.
## 2026-11-21 persistent Vercel workspace session provider (PR #175)

- Added VercelWorkspaceSessionProvider alongside the one-shot Vercel adapter. It creates persistent Vercel sandboxes with deny-all networking, a dedicated unprivileged Linux user, hashed scope tags, and bounded snapshot retention.
- Remote create/get/snapshot/delete operations require project-matched egress consent and the exact vercel.com allowlist. Execution rechecks SQLite session ownership, capability scope/revocation, and the current lease fencing token.
- Commands use argv, a canonical workspace-relative working directory with realpath containment checks, a combined output-byte cap, registered-secret redaction, and bounded timeout/cancellation handling. Truncated output is suppressed entirely to avoid partial-secret disclosure.
- Sandbox.snapshot() must return status=created after initialization and every command. This captures the filesystem and stops the VM between calls, so guest processes do not survive while workspace files persist. Close confirms sandbox deletion and requests asynchronous orphan-snapshot deletion.
- Fake-client tests cover lifecycle, egress, scope-tag mismatch, capability path/revocation, stale fencing, output caps, timeout, secret redaction, and cleanup failure. Mandatory Ubuntu/Windows Node 20/22 PR CI passed.
- This is not live Vercel acceptance. Provider-validated recovery/adoption, restart recovery, byte transfer, secret/symlink-safe source enumeration, conflict-safe apply, and CLI registration remain open. COMMAND_TOOL remains disabled.

## Vercel workspace home boundary (PR #195)

- The SDK-created `harness` user's home directory must equal `/home/harness` exactly.
- The provider rechecks this value after sandbox reattachment before resolving the workspace root or command working directory.

## 2026-11-21 Vercel workspace snapshot lifetime bounds (PR #190)

- `snapshotExpirationMs` now has a hard maximum of seven days.
- Workspace creation rejects a TTL longer than the configured snapshot expiration, preventing a session record from outliving its durable provider snapshot.
- Added regression coverage for the hard ceiling and TTL mismatch; synchronized the Vercel component guide.


- `maxPendingOperations` now has a hard maximum of 4096, bounding queued semantic work even when callers override the default.
- `reindexBatchSize` now has a hard maximum of 1000, bounding each embedding/vector-upsert batch.
- Added configuration regression tests for values above both ceilings and synchronized component docs.

## 2026-11-21 bounded semantic sidecar metadata (PR #181)

- Rebuild writes only active semantic facts to the disposable index sidecar, preserving insertion order and source byte ranges, without first writing every historical row to a temporary file.
- Normal updates/deletions compact the sidecar when it exceeds max(64 KiB, active fact count × 256 bytes).
- The authoritative append-only semantic event log is never truncated or rewritten.
- Added tests for 1,200 replacements of one fact and for delete/reinsert ordering after a sidecar rebuild; both verify that history remains intact while sidecar size stays bounded.

## 2026-11-21 shared secret-path policy for workspace transfer (PR #179)

- Moved the existing model-facing secret-path matcher into src/architecture/secret-paths.ts and reused it from both tools-local and workspace transfer validation.
- Workspace transfer paths now reject .env variants, SSH/AWS credential paths, private keys/certificates, credential/service-account files, secrets manifests, and Harness/Git/dependency internals (.harness, .git, node_modules).
- Added manifest path regression cases. This is a local validation guard; provider-side enumeration must still reject symlinks and special files before producing a manifest.
## 2026-11-21 bounded retrieval-rank index preparation (PR #177)

- Added configurable and hard-capped limits for raw file paths, total source bytes, line count, per-file chunk count, total prepared chunks, and prepared UTF-8 chunk bytes.
- Chunk generation enforces count and byte budgets incrementally rather than building unbounded chunk arrays first.
- retrieval-rank rejects truncated ripgrep file listings and over-budget index batches before vector-store mutation. Excessive line counts are rejected before creating the line array; search skips files exceeding per-file chunk limits.
- Added regression tests for hard ceilings, source/list/chunk budgets, line-count rejection, and no vector-store open on preparation-limit failures.
- This bounds retrieval-rank preparation only. Semantic reindex metadata scans, other prepared chunk lists, and measured large-store/large-file memory remain open.

## 2026-11-21 shared secret-path policy for workspace transfer (PR #178)

- Moved the existing model-facing secret-path matcher into src/architecture/secret-paths.ts and reused it from both tools-local and workspace transfer validation.
- Workspace transfer paths now reject .env variants, SSH/AWS credential paths, private keys/certificates, credential/service-account files, secrets manifests, and Harness/Git/dependency internals (.harness, .git, node_modules).
- Added manifest path regression cases. This is a local validation guard; provider-side enumeration must still reject symlinks and special files before producing a manifest.

## 2026-11-16 shared budget enforcement integrated (PR #130)

- Main baseline: `0e2e38d5ea9e5b40d74422abccda4d9173c00b33`. PR #129 merged the SQLite budget reservation store after its initial Windows CI failure exposed concurrent read handles blocking atomic replacement. The fix makes existing-file readers share the cross-process lock; the full matrix passed on the corrected head.
- PR #130 wires shared SQLite reservations into `BudgetGate` and `LLMService`. The coding profile automatically uses `.harness/state.sqlite` per project when hard limits are configured. Shared session/day hard limits reserve before dispatch, settle actual usage, release unused capacity, and fail closed when the store is unavailable.
- Added two-service and two-profile tests that share one database and prove a second call cannot pass a session hard limit while the first call is in flight. Shared usage is available through `statusAsync(sessionId)`; synchronous status remains process-local.
- The legacy `budgets.statePath` cannot be combined with shared reservations yet. Rate-limit windows/concurrency permits and workspace leases are still not migrated. PR #130 CI is pending.
- No local commands were run; GitHub Actions is the test environment under D-117.

---

## 2026-11-16 SQLite budget reservation store started (PR #129)

- Main baseline: `5ebd1156c31c02b62e79f779becbb4ef7dd05dab`. PR #128's SQLite transaction/migration foundation merged; post-merge main CI run #852 passed all 10 jobs.
- PR #129 adds `SQLiteBudgetReservationStore` implementing the shared budget reservation contract: committed usage plus active reservation checks, hard-limit consistency, accepted/rejected idempotency, one-time actual-usage settlement, release, expiry, and bounded cleanup.
- Its independent-process test starts six workers against a hard limit of one and expects exactly one reservation to succeed. PR #129 CI is pending.
- This store is not yet integrated into `Budgets`, `BudgetGate`, or `LLMService`. Existing runtime budget enforcement remains process-local. Shared rate-limit windows, concurrency permits, and workspace leases remain open.
- No local commands were run; GitHub Actions is the test environment under D-117.

---

## 2026-11-16 SQLite shared-state foundation started (PR #128)

- Main baseline: `09ebc945ae27713f8c531bf99c243c484f6281d9`. PR #126's post-merge main CI run #847 passed all 10 jobs; PR #127 documentation reconciliation passed its full 10-job matrix and was merged.
- PR #128 adds `SQLiteDatabase` using sql.js WebAssembly, the existing cross-process file lock, atomic file replacement, and ordered/checksummed migrations. Tests cover read-only planning, migration application, stale plans, checksum drift, rollback, symlink refusal, and independent-process updates.
- This foundation reloads and exports the full database on each write, so it is intended only for bounded coordination metadata. Budget reservations, rate-limit windows/permits, and leases are not yet integrated. Phase 2 is not complete and the old process-local budget behavior remains.
- No local commands were run; PR CI is the test environment under D-117.

---

## 2026-11-16 Vercel output-cap cancellation merged (PR #126)

- PR #126 merged as `4fff23a5a1c3bf6444eeb5fbe898ecd57e843d06` on top of main `54a6619e728a2c84adb950c86ba5be7ba1cae888`.
- PR-head CI run #846 passed all 10 jobs, including Ubuntu/Windows Node 20.19.0/22.12.0 verification, docs/component drift, secrets/dependencies, license inventory, architecture baseline, and `ci-pass`. Post-merge main CI run #847 is pending.
- Vercel now requests one SIGTERM through `Command.kill()` when either stdout or stderr exceeds its independent output cap, then drains until the SDK iterator settles. Fake-client tests verify the request, not live remote termination or SDK-internal buffering.
- Live Vercel S4 acceptance remains open. `COMMAND_TOOL` remains disabled. Stale draft PR #123 was closed as superseded by #126.

---

## 2026-11-16 Vercel output-cap cancellation rebased (PR #126)

- Main baseline: `54a6619e728a2c84adb950c86ba5be7ba1cae888`; post-merge CI run #840 passed all 10 jobs, including all four Ubuntu/Windows Node 20.19.0/22.12.0 verification jobs and `ci-pass`.
- Replacement PR #126 is based on this main commit. It adds a single SIGTERM request through the Vercel SDK command `kill()` when either output stream exceeds its configured cap, fake-client regression coverage, and the benchmark fake method.
- PR #126 CI is pending. Main behavior is unchanged until merge. Fake-client tests do not prove live SDK buffering or remote process-tree termination; S4 remains open and `COMMAND_TOOL` remains disabled.
- Stale draft PR #123 is superseded by #126 and should not be merged.

---

## 2026-11-16 Markdown consolidation and current main status (baseline 46e12e63)

- PR #124 merged as `46e12e6343a76e34a910de447a82a8415644bae8`. It synchronized `STATE.md`, `status.md`, `ROADMAP.md`, `BUILD-PLAN.md`, and the audit checklist; removed superseded `docs/AUDIT-CLOSEOUT.md`; and corrected manifest/recurring-audit references.
- PR #124 CI run #837 (`43868270766`) passed all 10 jobs. Post-merge main CI run #838 (`43868684870`) also passed all 10 jobs, including Ubuntu/Windows Node 20.19.0/22.12.0, documentation drift, dependency/security checks, license inventory, architecture baseline, and `ci-pass`. The acceptance-gates job explicitly does not run live acceptance.
- Main has 72 Markdown files after the first cleanup. This follow-up removes two additional redundant summaries: the obsolete root Vercel patch-status file and the duplicate owner-decision summary. Their current content is covered by the Vercel component guide, `STATE.md`, `ROADMAP.md`, and append-only `decisions.md`.
- Main source `src/bundles/sandbox-vercel/index.ts` does not expose `Command.kill()` and continues draining logs after the output cap. Draft PR #123 proposes SIGTERM at the cap but is unmerged, based on an older main SHA, and has no verified CI result for its corrected head. Live SDK buffer and remote termination behavior remain unverified.

---

## 2026-11-16 current main status (baseline 083b8cc4)

- Current main: `083b8cc4be503dade5acd32fcb5b8eda48cc2a24`. Main CI run #835 (`43758536354`) completed successfully with 10/10 jobs. CI acceptance-gates status does not constitute live Vercel/model acceptance.
- PR #113 merged retrieval collection ownership checks, owner-aware collection resets, and safer per-file replacement ordering. PR #114 made `ci-pass` require every mandatory job to succeed and expanded `npm audit` to include development dependencies.
- PRs #115-117 bounded outstanding session-log appends, semantic-memory operations, and persistent episodic writes. Session-log queue entries are released after completion and its sequence cache is capped at 256 sessions.
- PR #118 disabled host-generated-code execution, host-backed retrieval smoke, and arbitrary host command execution under D-117. `AGENTS.md` now directs repository checks to GitHub Actions and does not direct agents to use the disabled host runner.
- PR #119 added incremental bounded serialization for plain object/array tool results, with character, node, and depth limits. It avoids invoking arbitrary custom serializers for unsupported objects.
- PR #120 reconciled the audit checklist, state, roadmap, and architecture documentation with merged main.
- PR #121 added `reindexBatchSize` (default 64) and performs semantic embedding/vector upserts in batches. CI run #43757666162 measured 2,000 facts, 32 embedding requests, and 32 vector upserts (31 x 64, one x 16). p50 reindex time was 193.104 ms; p50 observed RSS delta was 1,941,504 bytes, with a 67,715,072-byte maximum across three samples. The complete fact array is still loaded and reindex is not resumable.
- PR #122 synchronized audit state after #121. The current main baseline and successful run #835 supersede the earlier in-progress CI references in this status history.
- PR-head CI passed for #113 (`43632476855`), #114 (`43632866040`), #115 (`43754058474`), #116 (`43754660989`), #117 (`43755063045`), #118 (`43755514677`), and #119 (`43756237948`). PRs #120-122 are merged. Current main CI run #835 (`43758536354`) passed all 10 jobs.
- Vercel adapter output capture on main uses the SDK async logs iterator with bounded per-stream UTF-8 buffers. It still drains after reaching the cap; draft PR #123 proposes SIGTERM at the cap. Its corrected head has no verified CI result yet, and live SDK internal-buffer/remote termination behavior remains unverified. No live Vercel execution is claimed.
- Remaining architecture work: SQLite shared transactional state; task-scoped workspace lifecycle/transfer/result synchronization; indexed episodic duplicate lookup and full-history scan reduction; durable-history paging and searchable-memory quotas; bounded indexing for large files; semantic fact-array paging/checkpoints; cross-process reservations; and the incomplete file-by-file audit.
- D-110/D-117/D-118/D-119 remain binding. `COMMAND_TOOL` remains disabled.

---

## 2026-11-14 open-item closeout pass (main baseline 74ae26a)

- Implemented bounded Vercel output collection using the SDK detached-command logs async iterator. The adapter no longer calls stdout()/stderr() methods that collect full strings. It retains at most the configured byte limit per stream, does not split UTF-8 code points, and marks truncation.
- Added fake-client tests for independent stdout/stderr limits and UTF-8 boundaries. Focused provider suite: 14 passed.
- Reran the full Linux suite: 57 files passed, 2 skipped; 1,179 tests passed, 106 skipped.
- Reran typecheck/lint, docs generation/check (73 Markdown files), secret scan, production dependency audit (0 vulnerabilities), license inventory (272 entries), and diff whitespace check. All passed.
- Reran architecture baselines on Node 22.23.5 / Linux x64 / 2 vCPUs. Session append at 100k events p50 120.151 ms / p95 125.015 ms; episode duplicate check p50 329.936 ms / p95 348.579 ms; selective query p50 183.223 ms / p95 192.947 ms. Retrieval indexing: 1,740 chunks p50 548.634 ms / p95 617.717 ms. Semantic reindex: 2,000 facts with 64-item embedding batches. Output stream fake: 8m chars per stream p50 25.761 ms / p95 38.410 ms; retained output 100,038 bytes including marker.
- Cross-process SQLite reservation acceptance is NOT complete. There is no SQLite provider/runtime on this baseline. The existing independent-process benchmark is a negative control showing oversubscription (2/4/8 processes admit 2/4/8 reservations at hard limit 1).
- Task-scoped workspace acceptance is NOT complete. Only type contracts/design rules exist; lifecycle, capability enforcement, workspace transfer, result synchronization, and crash recovery are not implemented. COMMAND_TOOL remains disabled.
- Live Vercel acceptance is NOT run. No VERCEL_TOKEN / VERCEL_TEAM_ID / VERCEL_PROJECT_ID are present in this sandbox, and its network allow-list excludes Vercel hosts. No egress consent or allow-list changes were made.
- PR #106 head 305d2e5 passed CI run #784 on Ubuntu and Windows with Node 20.19.0 and 22.12.0. The run passed typecheck, lint, full tests, architecture benchmarks, docs/component drift, secrets/dependencies, license inventory, and ci-pass. The separate Vercel deployment status failed due its deployment rate limit; it is not a test failure.
- Performance baseline documentation was reconciled to main 74ae26a and current measurements. Full file-by-file audit remains open and was excluded from this pass.

## 2026-11-14 post-PR-100 audit continuation

- PR #100 merged to main as `41ca36359b6502c986fd41924cbc6b1d643b1077`.
- Post-merge CI run #761 passed all jobs, including `ci-pass`, typecheck, lint, full tests, docs/component drift, secrets/dependencies, license inventory, architecture benchmarks, and Ubuntu/Windows on Node 20.19.0 and 22.12.0.
- Current repository inventory: 352 tracked files; 214 files under `src/`, `test/`, and `scripts/`. The complete file-by-file and cross-folder audit is still in progress.
- Reconfirmed AUD-007 and AUD-008: session-log append and episodic duplicate/query paths still scan/load full histories.
- AUD-021 and AUD-035 are fixed in main and have regression coverage. Their older open statuses in the audit register are being corrected.
- AUD-048: session-log parent symlink redirection is fixed in PR #101; its prior head passed CI run #763.
- AUD-049: compaction ledger reads/writes were vulnerable to symlink redirection through a predictable temporary filename. The updated PR #101 adds no-follow reads, parent checks, random exclusive temp files, and three regression tests; fresh CI is pending.
- No live Vercel acceptance, cloud workspace transfer, or bounded SDK streaming is claimed. D-110/D-117/D-118 remain binding.

The next audit pass continues with retrieval, embeddings/vector storage, orchestration, policy, tools, CLI, scripts, tests, and cross-folder call paths.

---

## 2026-11-14 documentation consolidation baseline

This entry is the current session status. Earlier dated entries below are retained as historical records and must not be treated as current instructions where they conflict with the latest decisions.

- The documentation consolidation baseline was main commit `81d7bf837254b8526b60aa240d6a31923647a890`. The separate codebase audit remains in progress on PR #92.
- D-117 authorizes command execution only through an explicitly selected remote cloud sandbox. D-110 still permanently holds Docker/WSL/Crabbox S0 and prohibits host execution.
- D-118 selects Vercel Sandbox as the first cloud provider. Its adapter is implemented with fake-client tests, but no project workspace transfer, result synchronization, lifecycle audit, CLI/profile registration, or live end-to-end acceptance is complete. `COMMAND_TOOL` remains disabled.
- Audit branch CI run `43516548037` passed on commit `30401b9267fbf5e2578b752f61ba802a2e1dba1c`, including Windows/Ubuntu, typecheck, lint, tests, docs drift, secret scan, dependency audit, and license inventory. A scoped override pins nested Zod to 4.6.7. Later documentation-only audit commits are being rechecked; main is unchanged until PR #92 merges.
- S4 is open as cloud-only acceptance, not passed. S6 and S7 remain open/reconciliation-required. S0 is permanently held; S1 is deferred. S5 and distribution are out of scope.
- GitHub reports branch protection disabled. Owner action remains required to protect `main` and require `ci-pass`.

The ordered next actions are in [docs/BUILD-PLAN.md](BUILD-PLAN.md). The full scope and exit criteria are in [docs/ROADMAP.md](ROADMAP.md), and the single current state table is [docs/STATE.md](STATE.md).

---
 (PR #182)

- `maxPendingOperations` now has a hard maximum of 4096, bounding queued semantic work even when callers override the default.
- `reindexBatchSize` now has a hard maximum of 1000, bounding each embedding/vector-upsert batch.
- Added configuration regression tests for values above both ceilings and synchronized component docs.

## 2026-11-21 bounded semantic sidecar metadata (PR #181)

- Rebuild writes only active semantic facts to the disposable index sidecar, preserving insertion order and source byte ranges, without first writing every historical row to a temporary file.
- Normal updates/deletions compact the sidecar when it exceeds max(64 KiB, active fact count × 256 bytes).
- The authoritative append-only semantic event log is never truncated or rewritten.
- Added tests for 1,200 replacements of one fact and for delete/reinsert ordering after a sidecar rebuild; both verify that history remains intact while sidecar size stays bounded.

## 2026-11-21 shared secret-path policy for workspace transfer (PR #179)

- Moved the existing model-facing secret-path matcher into src/architecture/secret-paths.ts and reused it from both tools-local and workspace transfer validation.
- Workspace transfer paths now reject .env variants, SSH/AWS credential paths, private keys/certificates, credential/service-account files, secrets manifests, and Harness/Git/dependency internals (.harness, .git, node_modules).
- Added manifest path regression cases. This is a local validation guard; provider-side enumeration must still reject symlinks and special files before producing a manifest.
## 2026-11-21 bounded retrieval-rank index preparation (PR #177)

- Added configurable and hard-capped limits for raw file paths, total source bytes, line count, per-file chunk count, total prepared chunks, and prepared UTF-8 chunk bytes.
- Chunk generation enforces count and byte budgets incrementally rather than building unbounded chunk arrays first.
- retrieval-rank rejects truncated ripgrep file listings and over-budget index batches before vector-store mutation. Excessive line counts are rejected before creating the line array; search skips files exceeding per-file chunk limits.
- Added regression tests for hard ceilings, source/list/chunk budgets, line-count rejection, and no vector-store open on preparation-limit failures.
- This bounds retrieval-rank preparation only. Semantic reindex metadata scans, other prepared chunk lists, and measured large-store/large-file memory remain open.

## 2026-11-21 shared secret-path policy for workspace transfer (PR #178)

- Moved the existing model-facing secret-path matcher into src/architecture/secret-paths.ts and reused it from both tools-local and workspace transfer validation.
- Workspace transfer paths now reject .env variants, SSH/AWS credential paths, private keys/certificates, credential/service-account files, secrets manifests, and Harness/Git/dependency internals (.harness, .git, node_modules).
- Added manifest path regression cases. This is a local validation guard; provider-side enumeration must still reject symlinks and special files before producing a manifest.

## 2026-11-16 shared budget enforcement integrated (PR #130)

- Main baseline: `0e2e38d5ea9e5b40d74422abccda4d9173c00b33`. PR #129 merged the SQLite budget reservation store after its initial Windows CI failure exposed concurrent read handles blocking atomic replacement. The fix makes existing-file readers share the cross-process lock; the full matrix passed on the corrected head.
- PR #130 wires shared SQLite reservations into `BudgetGate` and `LLMService`. The coding profile automatically uses `.harness/state.sqlite` per project when hard limits are configured. Shared session/day hard limits reserve before dispatch, settle actual usage, release unused capacity, and fail closed when the store is unavailable.
- Added two-service and two-profile tests that share one database and prove a second call cannot pass a session hard limit while the first call is in flight. Shared usage is available through `statusAsync(sessionId)`; synchronous status remains process-local.
- The legacy `budgets.statePath` cannot be combined with shared reservations yet. Rate-limit windows/concurrency permits and workspace leases are still not migrated. PR #130 CI is pending.
- No local commands were run; GitHub Actions is the test environment under D-117.

---

## 2026-11-16 SQLite budget reservation store started (PR #129)

- Main baseline: `5ebd1156c31c02b62e79f779becbb4ef7dd05dab`. PR #128's SQLite transaction/migration foundation merged; post-merge main CI run #852 passed all 10 jobs.
- PR #129 adds `SQLiteBudgetReservationStore` implementing the shared budget reservation contract: committed usage plus active reservation checks, hard-limit consistency, accepted/rejected idempotency, one-time actual-usage settlement, release, expiry, and bounded cleanup.
- Its independent-process test starts six workers against a hard limit of one and expects exactly one reservation to succeed. PR #129 CI is pending.
- This store is not yet integrated into `Budgets`, `BudgetGate`, or `LLMService`. Existing runtime budget enforcement remains process-local. Shared rate-limit windows, concurrency permits, and workspace leases remain open.
- No local commands were run; GitHub Actions is the test environment under D-117.

---

## 2026-11-16 SQLite shared-state foundation started (PR #128)

- Main baseline: `09ebc945ae27713f8c531bf99c243c484f6281d9`. PR #126's post-merge main CI run #847 passed all 10 jobs; PR #127 documentation reconciliation passed its full 10-job matrix and was merged.
- PR #128 adds `SQLiteDatabase` using sql.js WebAssembly, the existing cross-process file lock, atomic file replacement, and ordered/checksummed migrations. Tests cover read-only planning, migration application, stale plans, checksum drift, rollback, symlink refusal, and independent-process updates.
- This foundation reloads and exports the full database on each write, so it is intended only for bounded coordination metadata. Budget reservations, rate-limit windows/permits, and leases are not yet integrated. Phase 2 is not complete and the old process-local budget behavior remains.
- No local commands were run; PR CI is the test environment under D-117.

---

## 2026-11-16 Vercel output-cap cancellation merged (PR #126)

- PR #126 merged as `4fff23a5a1c3bf6444eeb5fbe898ecd57e843d06` on top of main `54a6619e728a2c84adb950c86ba5be7ba1cae888`.
- PR-head CI run #846 passed all 10 jobs, including Ubuntu/Windows Node 20.19.0/22.12.0 verification, docs/component drift, secrets/dependencies, license inventory, architecture baseline, and `ci-pass`. Post-merge main CI run #847 is pending.
- Vercel now requests one SIGTERM through `Command.kill()` when either stdout or stderr exceeds its independent output cap, then drains until the SDK iterator settles. Fake-client tests verify the request, not live remote termination or SDK-internal buffering.
- Live Vercel S4 acceptance remains open. `COMMAND_TOOL` remains disabled. Stale draft PR #123 was closed as superseded by #126.

---

## 2026-11-16 Vercel output-cap cancellation rebased (PR #126)

- Main baseline: `54a6619e728a2c84adb950c86ba5be7ba1cae888`; post-merge CI run #840 passed all 10 jobs, including all four Ubuntu/Windows Node 20.19.0/22.12.0 verification jobs and `ci-pass`.
- Replacement PR #126 is based on this main commit. It adds a single SIGTERM request through the Vercel SDK command `kill()` when either output stream exceeds its configured cap, fake-client regression coverage, and the benchmark fake method.
- PR #126 CI is pending. Main behavior is unchanged until merge. Fake-client tests do not prove live SDK buffering or remote process-tree termination; S4 remains open and `COMMAND_TOOL` remains disabled.
- Stale draft PR #123 is superseded by #126 and should not be merged.

---

## 2026-11-16 Markdown consolidation and current main status (baseline 46e12e63)

- PR #124 merged as `46e12e6343a76e34a910de447a82a8415644bae8`. It synchronized `STATE.md`, `status.md`, `ROADMAP.md`, `BUILD-PLAN.md`, and the audit checklist; removed superseded `docs/AUDIT-CLOSEOUT.md`; and corrected manifest/recurring-audit references.
- PR #124 CI run #837 (`43868270766`) passed all 10 jobs. Post-merge main CI run #838 (`43868684870`) also passed all 10 jobs, including Ubuntu/Windows Node 20.19.0/22.12.0, documentation drift, dependency/security checks, license inventory, architecture baseline, and `ci-pass`. The acceptance-gates job explicitly does not run live acceptance.
- Main has 72 Markdown files after the first cleanup. This follow-up removes two additional redundant summaries: the obsolete root Vercel patch-status file and the duplicate owner-decision summary. Their current content is covered by the Vercel component guide, `STATE.md`, `ROADMAP.md`, and append-only `decisions.md`.
- Main source `src/bundles/sandbox-vercel/index.ts` does not expose `Command.kill()` and continues draining logs after the output cap. Draft PR #123 proposes SIGTERM at the cap but is unmerged, based on an older main SHA, and has no verified CI result for its corrected head. Live SDK buffer and remote termination behavior remain unverified.

---

## 2026-11-16 current main status (baseline 083b8cc4)

- Current main: `083b8cc4be503dade5acd32fcb5b8eda48cc2a24`. Main CI run #835 (`43758536354`) completed successfully with 10/10 jobs. CI acceptance-gates status does not constitute live Vercel/model acceptance.
- PR #113 merged retrieval collection ownership checks, owner-aware collection resets, and safer per-file replacement ordering. PR #114 made `ci-pass` require every mandatory job to succeed and expanded `npm audit` to include development dependencies.
- PRs #115-117 bounded outstanding session-log appends, semantic-memory operations, and persistent episodic writes. Session-log queue entries are released after completion and its sequence cache is capped at 256 sessions.
- PR #118 disabled host-generated-code execution, host-backed retrieval smoke, and arbitrary host command execution under D-117. `AGENTS.md` now directs repository checks to GitHub Actions and does not direct agents to use the disabled host runner.
- PR #119 added incremental bounded serialization for plain object/array tool results, with character, node, and depth limits. It avoids invoking arbitrary custom serializers for unsupported objects.
- PR #120 reconciled the audit checklist, state, roadmap, and architecture documentation with merged main.
- PR #121 added `reindexBatchSize` (default 64) and performs semantic embedding/vector upserts in batches. CI run #43757666162 measured 2,000 facts, 32 embedding requests, and 32 vector upserts (31 x 64, one x 16). p50 reindex time was 193.104 ms; p50 observed RSS delta was 1,941,504 bytes, with a 67,715,072-byte maximum across three samples. The complete fact array is still loaded and reindex is not resumable.
- PR #122 synchronized audit state after #121. The current main baseline and successful run #835 supersede the earlier in-progress CI references in this status history.
- PR-head CI passed for #113 (`43632476855`), #114 (`43632866040`), #115 (`43754058474`), #116 (`43754660989`), #117 (`43755063045`), #118 (`43755514677`), and #119 (`43756237948`). PRs #120-122 are merged. Current main CI run #835 (`43758536354`) passed all 10 jobs.
- Vercel adapter output capture on main uses the SDK async logs iterator with bounded per-stream UTF-8 buffers. It still drains after reaching the cap; draft PR #123 proposes SIGTERM at the cap. Its corrected head has no verified CI result yet, and live SDK internal-buffer/remote termination behavior remains unverified. No live Vercel execution is claimed.
- Remaining architecture work: SQLite shared transactional state; task-scoped workspace lifecycle/transfer/result synchronization; indexed episodic duplicate lookup and full-history scan reduction; durable-history paging and searchable-memory quotas; bounded indexing for large files; semantic fact-array paging/checkpoints; cross-process reservations; and the incomplete file-by-file audit.
- D-110/D-117/D-118/D-119 remain binding. `COMMAND_TOOL` remains disabled.

---

## 2026-11-14 open-item closeout pass (main baseline 74ae26a)

- Implemented bounded Vercel output collection using the SDK detached-command logs async iterator. The adapter no longer calls stdout()/stderr() methods that collect full strings. It retains at most the configured byte limit per stream, does not split UTF-8 code points, and marks truncation.
- Added fake-client tests for independent stdout/stderr limits and UTF-8 boundaries. Focused provider suite: 14 passed.
- Reran the full Linux suite: 57 files passed, 2 skipped; 1,179 tests passed, 106 skipped.
- Reran typecheck/lint, docs generation/check (73 Markdown files), secret scan, production dependency audit (0 vulnerabilities), license inventory (272 entries), and diff whitespace check. All passed.
- Reran architecture baselines on Node 22.23.5 / Linux x64 / 2 vCPUs. Session append at 100k events p50 120.151 ms / p95 125.015 ms; episode duplicate check p50 329.936 ms / p95 348.579 ms; selective query p50 183.223 ms / p95 192.947 ms. Retrieval indexing: 1,740 chunks p50 548.634 ms / p95 617.717 ms. Semantic reindex: 2,000 facts with 64-item embedding batches. Output stream fake: 8m chars per stream p50 25.761 ms / p95 38.410 ms; retained output 100,038 bytes including marker.
- Cross-process SQLite reservation acceptance is NOT complete. There is no SQLite provider/runtime on this baseline. The existing independent-process benchmark is a negative control showing oversubscription (2/4/8 processes admit 2/4/8 reservations at hard limit 1).
- Task-scoped workspace acceptance is NOT complete. Only type contracts/design rules exist; lifecycle, capability enforcement, workspace transfer, result synchronization, and crash recovery are not implemented. COMMAND_TOOL remains disabled.
- Live Vercel acceptance is NOT run. No VERCEL_TOKEN / VERCEL_TEAM_ID / VERCEL_PROJECT_ID are present in this sandbox, and its network allow-list excludes Vercel hosts. No egress consent or allow-list changes were made.
- PR #106 head 305d2e5 passed CI run #784 on Ubuntu and Windows with Node 20.19.0 and 22.12.0. The run passed typecheck, lint, full tests, architecture benchmarks, docs/component drift, secrets/dependencies, license inventory, and ci-pass. The separate Vercel deployment status failed due its deployment rate limit; it is not a test failure.
- Performance baseline documentation was reconciled to main 74ae26a and current measurements. Full file-by-file audit remains open and was excluded from this pass.

## 2026-11-14 post-PR-100 audit continuation

- PR #100 merged to main as `41ca36359b6502c986fd41924cbc6b1d643b1077`.
- Post-merge CI run #761 passed all jobs, including `ci-pass`, typecheck, lint, full tests, docs/component drift, secrets/dependencies, license inventory, architecture benchmarks, and Ubuntu/Windows on Node 20.19.0 and 22.12.0.
- Current repository inventory: 352 tracked files; 214 files under `src/`, `test/`, and `scripts/`. The complete file-by-file and cross-folder audit is still in progress.
- Reconfirmed AUD-007 and AUD-008: session-log append and episodic duplicate/query paths still scan/load full histories.
- AUD-021 and AUD-035 are fixed in main and have regression coverage. Their older open statuses in the audit register are being corrected.
- AUD-048: session-log parent symlink redirection is fixed in PR #101; its prior head passed CI run #763.
- AUD-049: compaction ledger reads/writes were vulnerable to symlink redirection through a predictable temporary filename. The updated PR #101 adds no-follow reads, parent checks, random exclusive temp files, and three regression tests; fresh CI is pending.
- No live Vercel acceptance, cloud workspace transfer, or bounded SDK streaming is claimed. D-110/D-117/D-118 remain binding.

The next audit pass continues with retrieval, embeddings/vector storage, orchestration, policy, tools, CLI, scripts, tests, and cross-folder call paths.

---

## 2026-11-14 documentation consolidation baseline

This entry is the current session status. Earlier dated entries below are retained as historical records and must not be treated as current instructions where they conflict with the latest decisions.

- The documentation consolidation baseline was main commit `81d7bf837254b8526b60aa240d6a31923647a890`. The separate codebase audit remains in progress on PR #92.
- D-117 authorizes command execution only through an explicitly selected remote cloud sandbox. D-110 still permanently holds Docker/WSL/Crabbox S0 and prohibits host execution.
- D-118 selects Vercel Sandbox as the first cloud provider. Its adapter is implemented with fake-client tests, but no project workspace transfer, result synchronization, lifecycle audit, CLI/profile registration, or live end-to-end acceptance is complete. `COMMAND_TOOL` remains disabled.
- Audit branch CI run `43516548037` passed on commit `30401b9267fbf5e2578b752f61ba802a2e1dba1c`, including Windows/Ubuntu, typecheck, lint, tests, docs drift, secret scan, dependency audit, and license inventory. A scoped override pins nested Zod to 4.6.7. Later documentation-only audit commits are being rechecked; main is unchanged until PR #92 merges.
- S4 is open as cloud-only acceptance, not passed. S6 and S7 remain open/reconciliation-required. S0 is permanently held; S1 is deferred. S5 and distribution are out of scope.
- GitHub reports branch protection disabled. Owner action remains required to protect `main` and require `ci-pass`.

The ordered next actions are in [docs/BUILD-PLAN.md](BUILD-PLAN.md). The full scope and exit criteria are in [docs/ROADMAP.md](ROADMAP.md), and the single current state table is [docs/STATE.md](STATE.md).

---


## 2026-12-01 D-117 architecture benchmark correction

- Static audit found `scripts/architecture-retrieval-memory-baseline.ts` wired `Subprocess` and `RetrievalGrep`, causing its lexical ranking benchmark to invoke host ripgrep through the local subprocess service. This was a CI benchmark path, not the governed coding profile, but it violated the cloud-only execution boundary.
- Replaced those plugins with a deterministic in-process fixture candidate provider. The benchmark now measures file reading, chunk preparation, tokenization, and BM25 ranking without launching ripgrep. Added a regression assertion to `test/d117-host-execution-boundary.test.ts`.
- DBG-142 records the finding and scope. This does not close the full D-110/D-117 reachability audit. Fresh CI is required; no local process or host command was run.


## 2026-12-01 Vercel snapshot lifecycle integration audit

- The provider's `stopSandbox()` validates a snapshot ID but all current callers discard it. `VercelWorkspaceProviderOptions` has no `WorkspaceSnapshotStore`, and the provider does not implement `WorkspaceTransferProvider`.
- The current client contract cannot restore a named snapshot. The remote sandbox retains only its last snapshot and deletes evicted snapshots, without a durable Harness manifest association.
- This means snapshots are lifecycle checkpoints only, not transfer snapshots. Bounded byte reads/uploads, restore-by-ID, hash verification, staged publish and governed result application remain unimplemented. See DBG-143.
- CI run #1303 passed the full mandatory matrix on branch head `4369f530dcc46355de610d3cd9a07df4d6bdfc58`; the documentation update now requires a fresh run. The informational acceptance job did not run live Vercel tests.


## 2026-12-01 D-117 desktop benchmark boundary

- Disabled `app/desktop/bench/measure-electron.mjs` and `measure-tauri.mjs` before any setup or command invocation. Their previous instructions required native builds and process launches on a Windows developer host.
- Removed the unreachable native build, filesystem mutation, app-launch, and PowerShell measurement code. Both entrypoints now contain only the D-117 fail-closed guard; the shared helper retains only that guard and a pure process-tree aggregation function over supplied snapshots. Added D-117 regression coverage and updated the benchmark README to mark old Windows instructions historical only.
- Desktop native build measurements are now deferred until a remote-sandbox-compatible workflow and scope are approved. See DBG-144. Fresh CI is required.


## 2026-12-01 workspace enumeration allocation bound

- `enumerateWorkspaceTree()` now checks the remaining manifest-entry quota immediately after `readdir()`, before copying child names, sorting, allocating the collision set, or inspecting children. A regression test verifies an oversized listing fails before any lstat call.
- This bounds Harness-side duplicate metadata allocations only; the SDK has already materialized the `readdir()` result. Streaming directory enumeration remains an SDK-level limitation. See DBG-145. Fresh CI is required.


## 2026-12-01 D-109 label commit workflow under D-117

- Disabled `scripts/commit-eval-labels.ps1`, which invoked Git and npx from the Windows developer host. D-109 label staging, SHA-256 sidecar creation, commit, and verification remain required, but must be performed inside an explicitly selected remote cloud sandbox.
- Updated `docs/evidence/EVAL-10.md` with the remote-sandbox sequence. The TypeScript provenance helper remains for that workflow and must not be run on the developer host.
- CI #1333 found one faulty test assertion: the test mistook the wrapper's warning text mentioning `npx` for a command invocation. The assertion now checks actual command forms. No application tests failed; fresh CI is required.


## 2026-12-01 failure-ledger synchronization

- CI #1335's docs job failed because the event stream lacked an explicit `kind: "resolution"` for the corrected D-117 test-only assertion failure. The ledger reducer intentionally does not treat a generic review-success event as a resolution.
- Added the explicit resolution event and regenerated `docs/FAILURE-LEDGER.md` from the full event stream. CI #1335's Ubuntu test jobs are checking the corrected assertion; full matrix remains pending.

## 2026-12-01 Windows local path alias guard

- `confine()` now rejects NTFS alternate data stream separators, reserved device names, forbidden Windows filename characters, and trailing dot/space aliases before resolving the path.
- Standard drive prefixes remain supported. Exact `.` and `..` segments still pass through `path.resolve()` and the project-root containment check.
- Windows CI caught an overbroad trailing-dot rule that rejected `../outside.txt` before confinement; the guard now exempts exact dot segments. Full CI run [#46553015006](https://github.com/yash936936/Harness/actions/runs/46553015006) passed all 10 jobs.
- See DBG-150/151 and AUD-056/057. Live Vercel acceptance remains deferred.
## 2026-12-01 dangling-symlink parent guard

- Replaced `existsSync()` ancestor discovery with `lstatSync()`. Dangling symlink parents are now detected before recursive `mkdir()` can follow them.
- Added a regression test verifying that a dangling symlink to a missing outside directory does not create that directory.
- Full CI run [#46553859083](https://github.com/yash936936/Harness/actions/runs/46553859083) passed all 10 jobs. Same-user check-to-syscall races and cross-process write serialization remain documented limitations.

## 2026-12-01 Phase 3 semantic page benchmark

- Increased the architecture benchmark to 100,000 live semantic facts after 25,000 deletions and 25,000 reinserts (150,000 events). CI #1392 recorded cold sidecar rebuild p50/p95 3,610.508/3,678.053 ms, sampled RSS delta 28,139,520/31,985,664 bytes, and warm 50-row pages p50/p95 22.042/22.956 ms, 20.475/24.950 ms, and 18.413/25.360 ms at early/middle/late cursors.
- The event log was 26,350,000 bytes and compact sidecar 9,973,979 bytes. Three-sample p95 is the maximum; RSS sampling may miss peaks. This does not close constant-memory indexing, retained-history scaling, or reindex metadata scans. See DBG-153.


## 2026-12-01 D-117 standalone desktop benchmark audit

- Enumerated all 44 tracked files under `scripts/` on the PR #209 branch and inspected process-execution matches. Found `scripts/tauri-benchmark.ps1` still invoked `npm exec tauri build`, `Start-Process`, and `Stop-Process` on the host.
- Disabled the historical script with a fail-closed D-117 message and added a static regression in `test/d117-host-execution-boundary.test.ts`. No desktop build or host process was executed.
- Recorded P1 finding AUD-064 / DBG-158. Full D-110/D-117 reachability audit remains open.
- The prior PR #209 head `b1b5287d52f9d24fa8ea22d1f522a801b176d3ea` passed all 10 mandatory jobs in CI run #1508 (`46563151974`). The new fix is on head `df19a9dc99d647b19d81720d631e5939c4db3948`; fresh CI has not yet completed.


## 2026-12-01 D-117 and Phase 3 benchmark follow-up

- AUD-064/DBG-158 disables the standalone host-side Tauri benchmark and adds a static regression.
- DBG-159 isolates the three 100,000-fact semantic reindex samples into fresh child Node processes. Each worker creates and removes its own fixture and vector database; the parent aggregates only completed sample results.
- The old run #1493 measurements remain historical evidence from three sequential samples in one process. No isolated-process memory result is claimed until the latest architecture CI job completes.
- Fresh CI is required for the updated source and documentation. It must pass all mandatory Ubuntu/Windows Node 20/22 jobs, docs, dependency/security, license inventory, architecture baseline, and `ci-pass`.


## 2026-12-01 Windows host test runner restriction

- The script inventory found `scripts/test-windows-paused-lock.ps1` still ran `npm run test` on the developer host. Disabled it with a fail-closed D-117 message and added a static regression.
- The ordinary cross-process session-log tests remain in GitHub Actions. The special PsSuspend host experiment is deferred; no host process or test command was run.
- Recorded AUD-065 / DBG-160 (P1). Full D-110/D-117 script and downstream reachability review remains open.


## 2026-12-01 semantic reindex profiler scope correction

- Removed a duplicate `endStage()` after the timed reindex call. The profiler now pops the reindex-core frame once and starts post-reindex validation separately. See DBG-167.
- Commit `92dcedf90371b8389b4b6941457ac1c1ec345d43`; fresh CI is required. No local benchmark was run.


## 2026-12-01 semantic benchmark stage balance guard

- Added a fail-fast underflow check to `endStage()` and an end-of-sample assertion that no profiler stage frames remain open. This prevents malformed nested stage accounting from producing apparently valid reports. See DBG-168.
- Commit `f0595cc9cb15956e661affc041142041709f968a`; fresh CI is required.


## 2026-12-01 semantic reindex 100k fresh-process benchmark

- CI run #1569 (`46586623560`) passed all 10 mandatory jobs on PR #209 head `51bcd514f644e41c3059e4b49d278c930c40f7d6`.
- Three fresh-process 100,000-fact reindex samples: elapsed p50/p95 103,859.593/108,598.253 ms; throughput p50/p95 962.8/968.1 facts/s; sampled RSS increase p50/p95 896,860,160/931,106,816 bytes (855.3/888.0 MiB). Each sample embedded/upserted in 64-item batches and verified 100,000 vectors.
- The outer reindex-core RSS increase was about 839-872 MiB. Individual nested-stage invocation deltas do not explain retained memory across 1,563 batches. The current profiler cannot attribute cumulative native RSS to one stage. See DBG-169. Phase 3 remains open; no constant-memory claim is made.
- The informational acceptance job did not perform live Vercel acceptance.


## 2026-12-01 cumulative reindex memory attribution

- DBG-170 extends the 100k fresh-process semantic reindex profiler with per-stage invocation counts, last exit RSS, and cumulative net/positive end-of-invocation changes for RSS, V8 heap, external memory, and ArrayBuffers.
- Existing per-invocation peak deltas remain so transient growth can be compared with cumulative retained growth. The workload and 64-item batches are unchanged.
- Fresh full CI and architecture benchmark are required. These measurements remain diagnostic because GC/native allocator activity can cross phase boundaries.


## 2026-12-01 semantic reindex attribution follow-up

- CI #1576 (`46588306049`) passed all 10 mandatory jobs. Three fresh-process 100k-fact samples each recorded 1,563 vector-upsert calls. Cumulative net RSS change inside vector-upsert was 713.5-792.3 MiB; cumulative positive end-of-call growth was 792.8-797.5 MiB. The outer reindex-core net change was 841.1-846.5 MiB. Embedding RSS change was zero and source-page net change was small. See DBG-171.
- This points to repeated LanceDB merge-upsert/native allocator retention, but does not prove a leak. Keep crash-safe upsert semantics.
- The profiler called process.memoryUsage twice at each stage end, likely inflating the 132.95-second reindex timing. DBG-172 now reuses the observer snapshot. Fresh CI is required before publishing comparable timing.
