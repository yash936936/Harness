# Build plan

Updated 2026-12-01 against main `f10b42d431d1def70272ffd543945ea078340f48` (PR #208 merged). PR #209 remains open and unmerged. PR head `0fef329b819582227a7cac42ea2e02ab2c3f65b2` passed run `46539115253` (#1279), including `ci-pass` and the full Ubuntu/Windows Node 20/22 matrix. Additional audit/status documentation commits were added afterward and require a fresh CI run before the newest head can be called green. The informational live-acceptance job did not run. The active nine-loop queue is summarized below; detailed exit criteria are in [ROADMAP.md](ROADMAP.md), verified state and blockers in [STATE.md](STATE.md).

## Current work queue (2026-12-01)

- [~] **Loop 1: Filesystem security.** PR #209 adds earlier directory identity checks and optimistic stale-edit detection with a concurrent edit test. Current PR head passed run `46539115253` (#1279), including all OS/Node jobs. Residual same-user TOCTOU remains; broader path/symlink audit is open. Residual same-user TOCTOU remains. Complete remaining path/symlink audit.
- [~] **Loop 2: Phase 3 recovery.** Existing PRs #170, #174, #201, and #206 cover partial semantic append, session-log cursor invalidation, sidecar recovery, and cross-process churn. Continue only missing reindex/restart/large-store evidence.
- [~] **Loop 3: Memory scalability.** PRs #177, #182, #198, #199 and #202 add indexing bounds, semantic quotas, allocation reduction and a 12 MiB retrieval benchmark. PR #209 adds a 1 MiB JSONL line cap, which passed the current PR head matrix in run `46539115253`. Inspect semantic metadata scans and near-limit peak-memory evidence.
- [~] **Loop 4: Workspace transfer.** PR #207 adds provider-backed metadata enumeration and bounded transfer primitives. Implement actual byte reads/uploads, hash checks, quotas and interrupted transfer recovery.
- [ ] **Loop 5: Workspace synchronization.** Implement staging, result collection, hash-based conflict detection, governed atomic apply, rollback and restart-safe apply recovery.
- [~] **Loop 6: Workspace recovery/lifecycle.** PRs #203-205 add provider-validated recovery, SQLite adoption and durable snapshot metadata. Finish uncertain remote-state reconciliation, consent-revoked cleanup and live acceptance. Do not prune durable workspace metadata without an owner-approved D-119 retention change; measure retained-history scaling instead.
- [~] **Loop 7: D-110/D-117 security audit.** PR #197 adds direct-import guards and profiles omit host Subprocess. DBG-138/140 record source-level import search: the only direct runtime source import is the generic Subprocess service, consumed only by the held Crabbox adapter; additional matches are CI/evaluation scripts, tests, and desktop benchmark utilities. Search is not a full import graph; dynamic loading, build inclusion, downstream construction, and execution guards remain open.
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

