# Roadmap

Updated 2026-12-28. Order of work: build everything, then test feature by feature ([TEST-PLAN.md](TEST-PLAN.md)). Previous roadmap: [archive](archive/ROADMAP-pre-2026-12-28.md).

## Goal

One local user can give a task, watch the agent find and change the right files, approve what they can fully see, and check the diff. Model failover and external memory are optional additions to that path.

## Phases

| Phase | Outcome | Batches | Rough size | Depends on |
|---|---|---|---|---|
| D1 Unblock | UI shows true data; no dead ends | B1 | S | none |
| D2 Usable agent | Find files, continue sessions, review full changes, see diff | B2, B3 | L | D1 |
| D3 Model orchestration | Optional Small/Medium/Large routing, task-specialized roles, bounded routine jobs, objective escalation and provider failover | B4, B5 | L | D1 and owner approval of D-121 |
| D4 External memory | Local REST (AGM) and MCP over HTTP | B6, B7 | M | D2 |
| D5 Hardening | Login secret, limits, per-page UI state | B8 | M | D1 to D4 |
| T Testing | Each feature tested one at a time | T1 to T8 | L | D1 to D5 |
| A Acceptance | Owner runs the whole path with a real model and real AGM | | S | T |

Sizes are relative (S, M, L), not dates.

## Specs
- [Core fixes](specs/core-fixes.md)
- [Model pool](specs/model-pool.md)
- [External memory](specs/external-memory.md)
- [AGM recommendations](AGM-RECOMMENDATIONS.md) (tracked in the AGM repo, not blocking)

## Not yet
Vercel sandbox, workspace transfer, `COMMAND_TOOL`, evaluation scoring, semantic/vector memory inside Harness, memory explorer additions, desktop, Crabbox, CubeSandbox, multi-user, LAN or hosted use, further performance benchmarks. D-110, D-117 and D-118 are unchanged.

## Risks
| Risk | Response |
|---|---|
| Defects pile up because new tests come last | Keep existing CI (typecheck, lint, current tests) on every batch; each batch ends with its "done when" checked by hand |
| Routing or failover sends project data to an unexpected provider | Per-entry binding consent and project-host consent; every attempt rechecks consent and is logged/shown |
| Rotating keys does not raise limits | UI warns for entries on the same provider account |
| MCP stdio would start a local process | HTTP only; stdio needs a new owner decision |
| External memory returns hostile text | Fenced as untrusted data; never changes policy or grants |

---
**Next:** Return to [context.md](../context.md) before starting a new task.
