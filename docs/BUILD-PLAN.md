# Build plan

Status values: todo, built, tested. "Built" means code exists and existing CI is green. Only [TEST-PLAN.md](TEST-PLAN.md) moves a row to "tested". Previous plan: [archive](archive/BUILD-PLAN-pre-2026-12-28.md).

| Batch | Items | Main files | Status |
|---|---|---|---|
| B1 Unblock | C1 to C6 | `src/server/local-api.ts`, `src/bundles/memory/store.ts`, `app/web/main.ts`, `app/web/api.ts` | built |
| B2 Agent can work | C7, C8 | `src/bundles/tools-local/`, `src/profiles/profile-coding.ts`, `src/bundles/orchestrator/`, `src/server/task-store.ts`, `src/server/task-routes.ts`, `src/server/start-ui.ts` | tested |
| B3 Review changes | C9 to C11 | `src/bundles/policy-gates/`, `src/server/approval-store.ts`, `app/web/main.ts` | built |
| B4 Pool core | M1 to M5 | new `src/bundles/model-pool/`, `src/bundles/model-adapter/` | built |
| B5 Pool setup and UI | M6 to M8 | `src/server/model-pool-setup*.ts`, `src/bundles/egress/`, `app/web/` | built |
| B6 Memory contract and AGM | E1 to E5 | `src/bundles/memory-external/`, project SQLite settings, task recall/write hooks | built |
| B7 MCP and settings UI | E6 to E8 | `src/bundles/memory-external/mcp-http.ts`, local API, `app/web/` | built |
| B8 Hardening | C12 to C15 | `src/server/`, `app/web/` | todo |

**Dependencies:** D-121 was approved on 2026-12-29, so B4/B5 may proceed. D-122 was approved by the owner on 2026-12-30, so B6/B7 may proceed under its loopback-only, separate-consent, AGM REST first, MCP Streamable HTTP second, no-stdio rules. B5-B7 are built on PR #250. Required CI is green on the latest head; keep these rows `built`, not `tested`, until browser and real AGM/MCP acceptance gates pass. The status column remains limited to todo, built, or tested.

## Review checklist for every batch
- The builder's report is not evidence. Read the diff.
- No change to hard denials, approval binding or audit logging without a decision.
- No host subprocess, including for MCP or file search.
- No secrets in logs, DTOs or the browser.
- Typecheck, lint and existing tests pass in GitHub Actions.
- Component guides regenerated (`npm run docs:components`).

---
**Next:** Return to [context.md](../context.md) before starting a new task.
