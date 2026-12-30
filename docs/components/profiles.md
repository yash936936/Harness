# Component: profiles

> Area type: support. Location: `src/profiles/`. Generated source details are maintained by `npm run docs:components`.

## Purpose

Composes a small number of coherent runtime bundles into named, tested startup profiles. A profile is an explicit service graph, not an automatic capability detector.

## Route

The coding profile composes session logging, egress, model adapter, disabled-by-default model pool, tool registry, agent loop, subagent scope, policy gates, input guard, local file tools, syntax parsing, memory, skills, orchestrator, router, sandbox, and evaluation. It pins the project root and project ID, and validates required services after startup.

## Config and invariants

- Project IDs scope egress consent; the coding profile requires an absolute project root.
- The coding profile refuses unknown options and attempts to weaken policy gates.
- Default session ceilings are 600 requests and 2.5M tokens; persistent daily ceilings are 2,000 requests and 7.5M tokens, with soft warnings at 1,200 requests and 5M tokens. The defaults use the per-project SQLite reservation store across restarts.
- Command risk is wired into policy signals.
- Tool registration occurs after policy hooks are installed.
- Optional skills and semantic memory load only when explicitly configured.
- The coding profile registers `ctx.modelPool` after `ctx.llm`; M1 only validates configuration and exposes registry metadata. Routing, failover and escalation remain disabled by default.
- The profile's self-test verifies service wiring and policy enforcement.
- The coding profile registers search_code and list_code_files through LocalTools using bounded in-process traversal; it does not load the legacy subprocess-backed retrieval adapter.

## Known limits

- The coding profile does not currently register the Vercel provider or enable COMMAND_TOOL.
- D-117 allows commands only in an explicitly selected remote cloud sandbox. D-118 selects Vercel, but workspace transfer, result sync, audit, and live acceptance are incomplete.
- D-110 permanently holds Docker/WSL/Crabbox S0 and prohibits host fallback.
- A profile self-test and fake provider test are not live cloud acceptance.
- See STATE.md.

<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/profiles/errors.ts` | `ProfileError`, `missingFrom` | Raised when a profile refuses to boot, or boots and then finds a required service or guardrail is missing. |
| `src/profiles/profile-coding.ts` | `DEFAULT_CODING_BUDGETS`, `MIN_CONFIDENCE_THRESHOLD`, `ProfileCodingConfig`, `CODING_REQUIRED_SERVICES`, `missingServices`, `ProfileError`, `SELFTEST_SESSION`, `verifyGates` | **(no header comment)** |
| `src/profiles/profile-coding.yml` | - | **(no header comment)** |
| `src/profiles/profile-minimal.ts` | `ProfileMinimalConfig`, `MINIMAL_REQUIRED_SERVICES`, `missingMinimalServices` | **(no header comment)** |
| `src/profiles/profile-minimal.yml` | - | **(no header comment)** |
| `src/profiles/verify-gates.ts` | `SELFTEST_SESSION` | Boot-time policy enforcement self-test for profile-coding. |

**Imports other areas:** `agent-loop`, `app-core`, `egress`, `embeddings`, `eval-runner`, `input-guard`, `memory`, `memory-external`, `model-adapter`, `model-pool`, `orchestrator`, `policy-gates`, `retrieval-treesitter`, `router`, `sandbox`, `session-log`, `skills`, `subagent-scope`, `tool-registry`, `tools-local`, `vectorstore-lancedb`

**Tests:** (none matched by name)

<!-- END GENERATED -->

---
**Next:** Return to [context.md](../../context.md).
