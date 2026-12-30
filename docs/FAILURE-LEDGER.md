# Failure ledger

  > GENERATED from `docs/logs/events.jsonl` by `scripts/events/failure-report.mjs`. Do not edit by hand.
> Ordered by current occurrence count (failures since the last logged resolution), highest first. HOLD threshold: 3.

| # | Count | Total | Status | Area | Signature | First seen | Last seen | Last command |
|--:|--:|--:|---|---|---|---|---|---|
| 1 | 2 | 2 | watch | CI | `ci: test expectation stale after intentional behavior change` | 2026-11-10 | 2026-11-10 |  |
| 2 | 1 | 1 | seen | retrieval-rank | `src/bundles/retrieval-rank/index.ts(313,20): error TS2304: Cannot find name 'IndexSkip'.` | 2026-11-11 | 2026-11-11 | `npm run typecheck (GitHub Actions run #474)` |
| 3 | 0 | 2 | on-hold | S0 | `crabbox: cannot create : directory nonexistent` | 2026-11-08 | 2026-11-08 |  |
| 4 | 0 | 2 | resolved | CI | `typecheck: duplicate provider setup declarations and fetch mock init tuple typing` | 2026-12-25 | 2026-12-26 | `npm run typecheck (GitHub Actions run 51984053466, job 160727103116)` |
| 5 | 0 | 1 | resolved | CI | `app/web/api.ts(237,109): error TS18046: 'value.data' is of type 'unknown'.` | 2026-12-26 | 2026-12-26 | `npm run typecheck (GitHub Actions run #51999584227, Ubuntu Node 22.12.0)` |
| 6 | 0 | 1 | resolved | docs-component-sync | `component docs drift: docs/components/README.md stale` | 2026-12-25 | 2026-12-25 | `npm run docs:check (GitHub Actions run 51835515643, job 160254169053)` |
| 7 | 0 | 1 | resolved | docs-component-sync | `component docs drift: tool-registry generated block omitted ToolActivitySummary export` | 2026-12-26 | 2026-12-26 | `npm run docs:check (GitHub Actions run 51988982378)` |
| 8 | 0 | 1 | resolved | memory-external | `Cordis ctx.effect callback must return a cleanup function` | 2026-12-30 | 2026-12-30 | `npm run typecheck (PR #250, run #52770190365)` |
| 9 | 0 | 1 | on-hold | S0 | `crabbox doctor: host rsync missing` | 2026-11-08 | 2026-11-08 |  |
| 10 | 0 | 1 | resolved | docs-component-sync | `docs/components/memory.md generated block stale after B5 memory bundle reconciliation` | 2026-12-30 | 2026-12-30 | `npm run docs:check (PR #250, run #52770934648)` |
| 11 | 0 | 1 | resolved | server | `external-memory server route imports pointed to bundle-local modules after relocation` | 2026-12-30 | 2026-12-30 | `npm run typecheck (PR #250, run #52770190365)` |
| 12 | 0 | 1 | resolved | docs-event-ledger | `failure ledger is stale; run npm run events:report and commit the result` | 2026-12-26 | 2026-12-26 | `GitHub Actions run #51999584227, job 160776479898` |
| 13 | 0 | 1 | resolved | docs-component-sync | `generated memory-external component block listed a test outside the component-name prefix` | 2026-12-30 | 2026-12-30 | `npm run docs:check (PR #250, run #52770190365)` |
| 14 | 0 | 1 | resolved | CI | `local-api: fetch metadata test did not transmit sec-fetch-site with undici fetch` | 2026-12-26 | 2026-12-26 | `npm test (GitHub Actions run 51984340353, Ubuntu Node 20.19/22.12)` |
| 15 | 0 | 1 | resolved | CI | `local-api: host override test did not preserve custom Host header with undici fetch` | 2026-12-26 | 2026-12-26 | `npm test (GitHub Actions run 51985028507, Ubuntu Node 22.12.0)` |
| 16 | 0 | 1 | resolved | CI | `local-api: numeric Content-Length rejected by escaped digit regex` | 2026-12-26 | 2026-12-26 | `npm test (GitHub Actions run 51984340353, Ubuntu Node 20.19/22.12)` |
| 17 | 0 | 1 | on-hold | S0 | `local-container exited <n> during apt bootstrap` | 2026-11-08 | 2026-11-08 |  |
| 18 | 0 | 1 | resolved | CI | `profile-coding 5.6 policy-table integration test exceeded 5s Vitest timeout on Ubuntu Node 22.12.0` | 2026-12-01 | 2026-12-01 | `GitHub Actions run #46557532378, job 142336410454, attempt 1` |
| 19 | 0 | 1 | resolved | CI | `provider-setup: consent renewal race invoked project egress revoke twice` | 2026-12-26 | 2026-12-26 | `npm test (GitHub Actions run 51984340353, Ubuntu Node 20.19/22.12)` |
| 20 | 0 | 1 | resolved | CI | `rate-limiter test: remainingToday expected quota before active reservation` | 2026-12-26 | 2026-12-26 | `npm test (GitHub Actions run 51984340353, Ubuntu Node 20.19/22.12)` |
| 21 | 0 | 1 | resolved | docs-component-sync | `shell unmatched quote in event-log invocation` | 2026-12-25 | 2026-12-25 | `node scripts/events/log-event.mjs with single-quoted arguments` |
| 22 | 0 | 1 | resolved | ui-phase5-ci | `task and approval UI first full CI typecheck and component-doc drift` | 2026-12-26 | 2026-12-26 | `GitHub Actions run #51996088820` |
| 23 | 0 | 1 | resolved | task-routes | `task completion dereferenced memoryExternal in minimal task-route test contexts` | 2026-12-30 | 2026-12-30 | `npm test (PR #250, run #52770934648)` |
| 24 | 0 | 1 | resolved | CI | `tool-activity DTO parser: inferred outcome widened to string` | 2026-12-26 | 2026-12-26 | `npm run typecheck (GitHub Actions run 51988982378, Ubuntu Node 20.19.0/22.12.0)` |
| 25 | 0 | 1 | resolved | ui-store | `UI store tests expected SQLite migration 19 after migration 20 was added` | 2026-12-30 | 2026-12-30 | `npm test (PR #250, run #52770934648)` |
| 26 | 0 | 0 | resolved | evaluation-provenance | `D-109 human labels and D-117 host-side label helper` | 2026-12-26 | 2026-12-26 |  |
| 27 | 0 | 0 | resolved | project-sqlite-migrations | `separate UI migration ledger would conflict with existing project state stores` | 2026-12-26 | 2026-12-26 |  |
| 28 | 0 | 0 | resolved | approval-concurrency | `startup invalidation could cancel another active process's pending approvals` | 2026-12-26 | 2026-12-26 |  |

**HOLD** = the same failure recurred at least the threshold number of times without a resolution. Stop retrying it. See AGENTS.md, "Repeated failure rule". Log a `resolution` event once the part is changed wholesale or put on hold with a decision ID.

---
**Next:** Return to [`context.md`](../context.md).
