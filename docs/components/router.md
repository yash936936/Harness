# Component: router

> Area type: bundle. Location: `src/bundles/router/`. This guide describes the current implementation.

## Purpose

Selects a bounded tool-routing strategy for an agent step. It can use configured routing backends or a deterministic suite, then returns a candidate decision for the agent loop to apply within the caller's existing tool grant.

## Route (how control reaches it)

The profile installs the router as `ctx.router`. Agent-loop may consult it for the first read-only tool choice. Router backends and suite evaluation are implemented separately from the agent-loop; the loop remains responsible for enforcing the allowed tool set.

## Config surface and invariants

- Backend and suite configuration is explicit.
- Routing output can narrow the offered read-only tools but cannot add tools outside the caller's grant.
- Invalid or unavailable routing results must not widen permissions.
- The routing decision is advisory to tool selection; tool-registry remains the execution boundary.

## Known limits

- Routing quality depends on backend/model output and the available evaluation suite.
- A routing score is not a policy approval.
- The router does not own tool execution or side-effect authorization.
- The runtime bundle exports only in-process routing backends. The host-executable CommandBackend is isolated under scripts/router-command-backend.ts and is used only by the explicit router evaluation script; profiles must never import it.
- See D-006 and the router evaluation notes in `docs/status.md`.

<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/bundles/router/backends.ts` | `RulesBackend`, `WorkerLike`, `WorkerBackend` | **(no header comment)** |
| `src/bundles/router/index.ts` | `RouterConfig`, `Router`, `name`, `apply` | **(no header comment)** |
| `src/bundles/router/suite.ts` | `SuiteCase`, `SuiteClass`, `SUITE`, `CASES_PER_CLASS`, `MIN_CASES`, `suiteSha256`, `SUITE_SHA256`, `ClassResult`, `Verdict`, `verdict` | **(no header comment)** |
| `src/bundles/router/types.ts` | `DecisionClass`, `DECISION_CLASSES`, `Candidate`, `RouteRequest`, `Source`, `RouteDecision`, `RouterBackend`, `RouterStats` | The three decisions D-026 gives the router. Content-bearing calls and policy decisions are NOT here: they stay with the worker and the deterministic gates. |

**Imports other areas:** `agent-loop`

**Tests:** `test/router-wiring.test.ts`, `test/router.test.ts`

<!-- END GENERATED -->

---
**Next:** Return to [`context.md`](../../context.md).
