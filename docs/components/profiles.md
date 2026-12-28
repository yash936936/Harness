# Component: profiles

> Area type: support. Location: `src/profiles/`. Generated source details are maintained by `npm run docs:components`.

## Purpose

Composes Cordis service stacks. `profile-minimal` provides session logging, model access, tools, and the agent loop. `profile-coding` adds project file tools, bounded in-process project search/list, syntax parsing, semantic memory, skills, policy gates, input guard, orchestration, and evaluation. The coding profile deliberately does not register the host `Subprocess` service under D-117.

## Route

Callers use `bootProfileMinimal(config)` or `bootProfileCoding(config)`. The governed CLI and tests use `bootProfileCoding`; integrations may use the profile APIs directly. Each profile validates required services before returning.

## Config and invariants

- Project IDs scope egress consent; the coding profile requires an absolute project root.
- The coding profile refuses unknown options and attempts to weaken policy gates.
- Command risk is wired into policy signals.
- Tool registration occurs after policy hooks are installed.
- Optional skills and semantic memory load only when explicitly configured.
- The profile's self-test verifies service wiring and policy enforcement.

## Known limits

- The coding profile registers `search_code` and `list_code_files` through `LocalTools` using bounded in-process traversal; it does not load the legacy subprocess-backed retrieval adapter.\n- The coding profile does not currently register the Vercel provider or enable `COMMAND_TOOL`.
- D-117 allows commands only in an explicitly selected remote cloud sandbox. D-118 selects Vercel, but workspace transfer, result sync, audit, and live acceptance are incomplete.
- D-110 permanently holds Docker/WSL/Crabbox S0 and prohibits host fallback.
- A profile self-test and fake provider test are not live cloud acceptance.
- See [STATE.md](../STATE.md).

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

**Imports other areas:** `agent-loop`, `app-core`, `egress`, `embeddings`, `eval-runner`, `input-guard`, `memory`, `model-adapter`, `orchestrator`, `policy-gates`, `retrieval-treesitter`, `router`, `sandbox`, `session-log`, `skills`, `subagent-scope`, `tool-registry`, `tools-local`, `vectorstore-lancedb`

**Tests:** (none matched by name)

<!-- END GENERATED -->

---
**Next:** Return to [context.md](../../context.md).
