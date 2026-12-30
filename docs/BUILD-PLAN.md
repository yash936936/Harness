# Build plan

Status values: todo, built, tested. "Built" means code exists and existing CI is green. Only [TEST-PLAN.md](TEST-PLAN.md) moves a row to "tested". Previous plan: [archive](archive/BUILD-PLAN-pre-2026-12-28.md).

| Batch | Items | Main files | Status |
|---|---|---|---|
| B1 Unblock | C1 to C6 | `src/server/local-api.ts`, `src/bundles/memory/store.ts`, `app/web/main.ts`, `app/web/api.ts` | built |
| B2 Agent can work | C7, C8 | `src/bundles/tools-local/`, `src/profiles/profile-coding.ts`, `src/bundles/orchestrator/`, `src/server/task-store.ts`, `src/server/task-routes.ts`, `src/server/start-ui.ts` | tested |
| B3 Review changes | C9 to C11 | `src/bundles/policy-gates/`, `src/server/approval-store.ts`, `app/web/main.ts` | todo |
| B4 Model orchestration core | M1 to M5 | new `src/bundles/model-pool/`, `src/bundles/model-adapter/` | todo |
| B5 Model setup, routine jobs and UI | M6 to M8 | `src/server/provider-setup*.ts`, `src/bundles/egress/`, `app/web/` | todo |
| B6 Memory contract and AGM | E1 to E5 | new `src/bundles/memory-external/` | todo |
| B7 MCP and settings UI | E6 to E8 | same, `app/web/` | todo |
| B8 Hardening | C12 to C15 | `src/server/`, `app/web/` | todo |

**Dependency:** B4 and B5 remain blocked until the proposed D-121 multi-tier orchestration revision is explicitly accepted. The status column remains limited to todo, built, or tested.

## Review checklist for every batch
- The builder's report is not evidence. Read the diff.
- No change to hard denials, approval binding or audit logging without a decision.
- No host subprocess, including for MCP or file search.
- No secrets in logs, DTOs or the browser.
- Typecheck, lint and existing tests pass in GitHub Actions.
- Component guides regenerated (`npm run docs:components`).

---
**Next:** Return to [context.md](../context.md) before starting a new task.
