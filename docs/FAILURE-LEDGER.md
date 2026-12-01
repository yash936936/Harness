# Failure ledger

> GENERATED from `docs/logs/events.jsonl` by `scripts/events/failure-report.mjs`. Do not edit by hand.
> Ordered by current occurrence count (failures since the last logged resolution), highest first. HOLD threshold: 3.

| # | Count | Total | Status | Area | Signature | First seen | Last seen | Last command |
|--:|--:|--:|---|---|---|---|---|---|
| 1 | 2 | 2 | watch | CI | `ci: test expectation stale after intentional behavior change` | 2026-11-10 | 2026-11-10 |  |
| 2 | 1 | 1 | seen | retrieval-rank | `src/bundles/retrieval-rank/index.ts(313,20): error TS2304: Cannot find name 'IndexSkip'.` | 2026-11-11 | 2026-11-11 | `npm run typecheck (GitHub Actions run #474)` |
| 3 | 0 | 2 | on-hold | S0 | `crabbox: cannot create : directory nonexistent` | 2026-11-08 | 2026-11-08 |  |
| 4 | 0 | 1 | on-hold | S0 | `crabbox doctor: host rsync missing` | 2026-11-08 | 2026-11-08 |  |
| 5 | 0 | 1 | resolved | D-110-D-117-audit | `D-117 wrapper test rejects warning text instead of executable command` | 2026-12-01 | 2026-12-01 |  |
| 6 | 0 | 1 | on-hold | S0 | `local-container exited <n> during apt bootstrap` | 2026-11-08 | 2026-11-08 |  |
| 7 | 0 | 1 | resolved | dependency-security | `npm audit reports critical GHSA-ghv9-86vm-4v8m in cross-spawn 7.0.6` | 2026-12-01 | 2026-12-01 | `npm audit --audit-level=high (GitHub Actions run #1535, 46582603790)` |
| 8 | 0 | 1 | resolved | CI | `router.test.ts retained undefined FAKE fixture reference after host subprocess tests were removed` | 2026-12-01 | 2026-12-01 | `npm run typecheck (GitHub Actions run #1482, Ubuntu/Windows Node 20.19.0 and 22.` |
| 9 | 0 | 1 | resolved | CI | `Windows Node 20 semantic sidecar compaction test exceeded 60-second timeout` | 2026-12-01 | 2026-12-01 | `GitHub Actions run #1649, job 142461569940` |
| 10 | 0 | 1 | resolved | CI | `Windows Node 22.12.0 path traversal test rejected by invalid-segment validation before root confinement` | 2026-12-01 | 2026-12-01 | `npm test (GitHub Actions run #46552513066, job 142319381079)` |

**HOLD** = the same failure recurred at least the threshold number of times without a resolution. Stop retrying it. See AGENTS.md, "Repeated failure rule". Log a `resolution` event once the part is changed wholesale or put on hold with a decision ID.

---
**Next:** Return to [`context.md`](../context.md).
