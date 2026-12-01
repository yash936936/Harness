# Failure ledger

> GENERATED from `docs/logs/events.jsonl` by `scripts/events/failure-report.mjs`. Do not edit by hand.
> Ordered by current occurrence count (failures since the last logged resolution), highest first. HOLD threshold: 3.

| # | Count | Total | Status | Area | Signature | First seen | Last seen | Last command |
|--:|--:|--:|---|---|---|---|---|---|
| 1 | 2 | 2 | watch | CI | `ci: test expectation stale after intentional behavior change` | 2026-11-10 | 2026-11-10 |  |
| 2 | 1 | 1 | seen | retrieval-rank | `src/bundles/retrieval-rank/index.ts(313,20): error TS2304: Cannot find name 'IndexSkip'.` | 2026-11-11 | 2026-11-11 | `npm run typecheck (GitHub Actions run #474)` |
| 3 | 0 | 2 | on-hold | S0 | `crabbox: cannot create : directory nonexistent` | 2026-11-08 | 2026-11-08 |  |
| 4 | 0 | 2 | resolved | CI | `generated sandbox-vercel component inventory omitted snapshot hash exports` | 2026-12-01 | 2026-12-01 | `Manual re-audit after subsequent component documentation edit` |
| 5 | 0 | 2 | resolved | CI | `TypeScript parser errors in transfer-streams.ts` | 2026-12-01 | 2026-12-01 | `npm run typecheck (GitHub Actions run #1676, job 142475914027, Ubuntu Node 20.19` |
| 6 | 0 | 2 | resolved | CI | `workspace staging invalid-path test expected no writer cleanup` | 2026-12-01 | 2026-12-01 | `npm test (GitHub Actions run #1687, job 142479092996, Ubuntu Node 20.19.0)` |
| 7 | 0 | 1 | on-hold | S0 | `crabbox doctor: host rsync missing` | 2026-11-08 | 2026-11-08 |  |
| 8 | 0 | 1 | resolved | CI | `generated sandbox-vercel component inventory was stale` | 2026-12-01 | 2026-12-01 | `npm run docs:check (GitHub Actions run #1676, job 142475913758)` |
| 9 | 0 | 1 | resolved | phase4-workspace-transfer | `guest hash script emitted a literal backslash-n instead of a line terminator` | 2026-12-01 | 2026-12-01 | `Static review of WORKSPACE_HASH_SCRIPT before CI` |
| 10 | 0 | 1 | on-hold | S0 | `local-container exited <n> during apt bootstrap` | 2026-11-08 | 2026-11-08 |  |
| 11 | 0 | 1 | resolved | CI | `PR 218 merge tree omitted workspace transfer limits fixture` | 2026-12-02 | 2026-12-02 | `npm run typecheck (GitHub Actions run #1709, Windows Node 20 and 22, Ubuntu Node` |
| 12 | 0 | 1 | resolved | CI | `profile-coding 5.6 policy-table integration test exceeded 5s Vitest timeout on Ubuntu Node 22.12.0` | 2026-12-01 | 2026-12-01 | `GitHub Actions run #46557532378, job 142336410454, attempt 1` |
| 13 | 0 | 1 | resolved | CI | `sandbox-vercel generated component inventory export order stale` | 2026-12-02 | 2026-12-02 | `npm run docs:check (GitHub Actions run #1709, docs and component drift)` |

**HOLD** = the same failure recurred at least the threshold number of times without a resolution. Stop retrying it. See AGENTS.md, "Repeated failure rule". Log a `resolution` event once the part is changed wholesale or put on hold with a decision ID.

---
**Next:** Return to [`context.md`](../context.md).
