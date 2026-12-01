# Build plan

Updated 2026-12-01 against main `f10b42d431d1def70272ffd543945ea078340f48` (PR #208 merged). PR #209 remains open and unmerged. Source head `d6d878ecdfec2785f74f50f06fe4545571775686` passed all 10 mandatory jobs in run `46556545479`, including Ubuntu/Windows Node 20/22, `ci-pass`, and the 1.1m-event semantic page benchmark. Latest docs/event-log head `f5589da2f04b48eb1a4d4541cd03aca57120be13` also passed all 10 mandatory jobs in run `46557280611`. Separate Vercel commit status failed with `Deployment rate limited — retry in 24 hours`; this is not a test result or live acceptance. DBG-141 records the distinction. The active nine-loop queue is summarized below; detailed exit criteria are in [ROADMAP.md](ROADMAP.md), verified state and blockers in [STATE.md](STATE.md).

## Current work queue (2026-12-01)

- [~] **Loop 1: Filesystem security.** PR #209 fixes NEW-01/NEW-05 for same-process overlapping edits, rechecks parent identity after asynchronous comparisons, protects fallback cleanup, bounds JSONL line size, and rejects Windows path aliases. Latest head `936c623d938592acf741eed169643f39954f27ff` passed all 10 jobs in run `46553015006`. Cross-process edits and narrow same-user TOCTOU remain explicit residuals; broader path/symlink audit is still open.
- [~] **Loop 2: Phase 3 recovery.** Existing PRs #170, #174, #201, and #206 cover partial semantic append, session-log cursor invalidation, sidecar recovery, and cross-process churn. Continue only missing reindex/restart/large-store evidence.
- [~] **Loop 3: Memory scalability.** PRs #177, #182, #198, #199 and #202 add indexing bounds, semantic quotas, allocation reduction and a 12 MiB retrieval benchmark. PR #209 adds a 1 MiB JSONL line cap, which passed the latest branch-head matrix in run `46553015006`. Semantic page benchmark now reaches 100k live facts after five full delete/reinsert cycles across 1.1m durable events (CI #46556545479); cold rebuild p50/p95 is 3,933.808/3,959.779 ms and sampled RSS delta p50/p95 is 70.7/126.1 MB. The prior 2k-fact reindex benchmark in CI #46558030371 reports 791.892/829.396 ms p50/p95, 2,525.6/2,626.2 facts/s, and sampled RSS delta 1.35/68.34 MB p50/p95 (3 samples; p95 includes setup and has high variance). DBG-156 expands the three-sample reindex benchmark to 100,000 facts, the configured active-fact ceiling; fresh CI evidence is pending. Inspect semantic metadata scans and concurrent readers during rebuild; 5 ms RSS sampling can miss short-lived peaks and does not establish constant-memory rebuild.
- [~] **Loop 4: Workspace transfer.** PR #207 adds provider-backed metadata enumeration and bounded transfer primitives. DBG-145 adds an early per-directory entry-count check before Harness duplicates the SDK listing into name/collision structures; the SDK still materializes the initial readdir array. Implement actual byte reads/uploads, hash checks, quotas and interrupted transfer recovery. DBG-143: stopSandbox() currently discards snapshot IDs; no snapshot store is injected, no named-snapshot restore exists in the provider contract, and only the latest remote snapshot is retained.
- [ ] **Loop 5: Workspace synchronization.** Implement staging, result collection, hash-based conflict detection, governed atomic apply, rollback and restart-safe apply recovery.
- [~] **Loop 6: Workspace recovery/lifecycle.** PRs #203-205 add provider-validated recovery, SQLite adoption and durable snapshot metadata. Finish uncertain remote-state reconciliation, consent-revoked cleanup and live acceptance. Do not prune durable workspace metadata without an owner-approved D-119 retention change; measure retained-history scaling instead.
- [~] **Loop 7: D-110/D-117 security audit.** PR #197 adds direct-import guards and profiles omit host Subprocess. PR #209 branch disables the obsolete `scripts/diagnose-windows-env.cjs` host probe with regression coverage. DBG-138-142 record the partial static audit: direct runtime imports remain confined to the generic Subprocess service and held Crabbox adapter. A host-ripgrep call in the large-file retrieval CI benchmark was found and replaced with deterministic in-process fixture lookup; regression coverage was added. Disabled native desktop benchmark host-build/process-launch paths and the host-side D-109 PowerShell label commit wrapper under D-117 (DBG-144/146). D-109 Git/hash/commit steps remain required inside a selected remote cloud sandbox. DBG-155 disables the optional HARNESS_ROUTER_CMD host-executable evaluation path and adds static regression coverage; it does not close the full script/test/downstream reachability review. The CI retrieval benchmark host-ripgrep path is now removed and covered by regression.
- [ ] **Loop 8: Live Vercel acceptance.** Owner-run only after explicit project egress authorization and credentials. Fake-client tests and CI do not satisfy this gate.
- [ ] **Loop 9: Final audit/release.** Full file-by-file audit, cross-platform CI, regression/security/performance evidence, docs reconciliation and final report.

## Guardrails

- D-110: no Docker, WSL, Crabbox, or host execution.
- D-117: cloud sandbox only; no local or host fallback.
- D-118: Vercel Sandbox is the first provider, not yet end-to-end accepted.
- Never enable `COMMAND_TOOL` before workspace transfer, result sync, lifecycle audit, and policy tests pass.
- D-119: one SQLite DB per project, supported local filesystems only, durable history retained indefinitely by default, guarded workspace recovery.
- Do not weaken policy, suppress dependency audit, or fabricate acceptance evidence.

## Completion reporting

Report implementation, unit tests, CI, live smoke, and owner acceptance separately. A green CI run or fake-client test is not live cloud acceptance.

