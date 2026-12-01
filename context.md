# Harness project context

Read this file first, then follow [AGENTS.md](AGENTS.md). The current verified state is in [docs/STATE.md](docs/STATE.md); accepted owner decisions are in [docs/decisions.md](docs/decisions.md). Historical logs and plans are not current instructions.

## Project

Harness is a TypeScript multi-agent coding harness built on Cordis. It composes model access, tools, retrieval, memory, policy gates, sandbox providers, orchestration, and evaluation into profiles.

Repository: `yash936936/Harness`. Default branch: `main`.

## Current direction and binding policy

The target is a governed coding agent that uses cloud-hosted model inference and runs development commands only in an explicitly selected remote cloud sandbox.

- D-110 keeps Docker/WSL/Crabbox S0 permanently held. S1 remains deferred.
- D-117 authorizes cloud-only command execution. No host execution, local subprocess fallback, or automatic local provider selection.
- D-118 selects Vercel Sandbox as the first cloud provider.
- D-119 retains durable history indefinitely by default and governs project-local SQLite, single-host filesystem assumptions, and provider-validated workspace recovery. Do not add automatic pruning or deletion.
- Keep `COMMAND_TOOL` disabled until provider-backed transfer, safe result synchronization, lifecycle audit, and policy integration pass.
- Model egress and sandbox egress require separate project consent and host allowlists. Sandbox network access is deny-by-default.
- D-116 D3 and D-109 remain the evaluation rule: three sessions are qualitative; scoring requires at least 10 genuine sessions, owner-authored good/bad labels, and a committed hash before scorer output.
- D-115 keeps this a sample/research prototype, with no distribution or release artifact.

## Active repository state (2026-12-01)

Default-branch baseline: `main` at `f10b42d431d1def70272ffd543945ea078340f48`. The following work is on open PR branches and is not part of `main` until merged.

- **PR #209** is the active repository audit branch. It contains same-process filesystem write serialization, parent revalidation around edits and temporary writes, dangling-symlink and Windows path-alias checks, bounded JSONL reads, D-117 host-execution shutdowns, and Phase 3 performance evidence. It disables `HARNESS_ROUTER_CMD`: `scripts/eval-router.ts` rejects the setting, and `scripts/router-command-backend.ts` is a fail-closed stub without process APIs. It also raises semantic reindex benchmarking to 100,000 facts. Code head passed all 10 mandatory jobs in CI run #1493 (`46561721726`). Subsequent documentation updates record the 100k reindex evidence, resolved DBG-157, and regenerated failure ledger. The latest docs-only commits require fresh full CI; use the repository's current Actions run as the source of truth.
- **PR #212** adds bounded workspace metadata enumeration, exact root/entry realpath identity checks, hard-link exclusion, secret-path and case-collision checks, and cleanup regressions. Latest source CI run #1458 (`46559362976`) passed all 10 mandatory jobs. It does not implement provider-backed byte transfer or apply.
- **PR #213** removes host subprocess use from the architecture retrieval-memory benchmark, adds deterministic fixture candidate selection, and guards the source boundary. Its timing-provenance P2 finding was fixed and resolved; latest source CI run #1464 (`46559607614`) passed all 10 mandatory jobs.
- **PR #210** adds an in-memory semantic text-to-ID index; full CI run #46540968450 passed.
- **PR #211** reduces a Windows Node 22 semantic compaction fixture from 1,200 to 900 writes; full CI run #46552915874 passed.
- All five PRs remain open and unmerged. Do not merge without an explicit owner request.

## Phase 3: memory and retrieval

Semantic quotas, indexed lookups, paging, bounded embedding/upsert batches, checkpointed reindex, sidecar recovery, deletion-heavy tests, and retrieval allocation limits are implemented. The 100k-live-fact/1.1m-event retained-history page benchmark is separate from the reindex benchmark.

PR #209's 100,000-fact semantic reindex benchmark passed in run #1493 on Ubuntu Node 22.12.0: three samples measured elapsed p50/p95 98,243/100,138 ms, throughput 1,017.9/1,032.1 facts/s, and sampled peak RSS delta p50/max 65.7/892.3 MB. Each sample indexed 100,000 vectors with 1,563 batches of 64; event log 34.23 MB, identity index 18.92 MB, and checkpoint 0 bytes after completion. The first sample rose from 273 MB to 1.166 GB RSS; later samples started around 1.21/1.24 GB and added 59/66 MB. This needs fresh-process investigation before attributing the retained RSS to allocator behavior or a leak. Three samples make p95 the maximum, and 5 ms RSS sampling can miss peaks. This is not proof of constant-memory reindex, crash recovery, or semantic quality.

Remaining Phase 3 work: semantic metadata-scan analysis, concurrent readers during rebuild, crash/restart failure injection, retained-history scaling, and fresh-process memory comparison. Do not prune durable history under D-119.

## Phase 4: task-scoped workspaces

SQLite sessions, capabilities, leases, provider-validated recovery, snapshot metadata storage, metadata-only workspace enumeration, and bounded stream primitives exist. The Vercel session provider does not yet implement `WorkspaceTransferProvider`. Provider-backed byte reads/uploads, durable snapshot-to-manifest association, named snapshot restore, staged apply, conflict detection, rollback, and interrupted-transfer recovery remain open. Fake-client tests and CI are not live Vercel acceptance.

Live Vercel acceptance is deferred until non-live transfer, sync, lifecycle, and security gates are complete. It requires explicit owner authorization for project egress and approved credentials. Do not run it early.

## D-110/D-117 security audit

The built-in profiles exclude host Subprocess and Crabbox remains held. Direct imports under `src/` are guarded, and PR #209 disables the evaluation-only host router executable path, the obsolete host probe, native desktop benchmark host build/launch, and the host-side D-109 PowerShell label-commit wrapper. The complete indirect reachability audit remains open across generic bundles, scripts, tests, desktop paths, dynamic imports, and downstream construction.

## Source of truth

| Topic | Authoritative file |
|---|---|
| Agent instructions and security boundaries | `AGENTS.md` |
| Current state, blockers, and next work | `docs/STATE.md` |
| Accepted owner decisions | `docs/decisions.md` |
| Current implementation roadmap | `docs/ROADMAP.md` |
| Current task checklist and execution ledger | `docs/BUILD-PLAN.md` |
| User-triggered multi-loop task workflow | `docs/script.md` |
| Component index and guides | `docs/components/README.md` and `docs/components/<area>.md` |
| Append-only technical findings | `docs/debug.md` |
| Append-only command/review event history | `docs/logs/events.jsonl` |
| Generated repeated-failure summary | `docs/FAILURE-LEDGER.md` |
| Historical phase descriptions | `docs/phases.md` |
| Public-facing usage and verified capabilities | `docs/readme.md` |

## Required reading order

1. `AGENTS.md`
2. `docs/STATE.md` and the newest `docs/status.md` entry
3. `docs/FAILURE-LEDGER.md`
4. Relevant decisions in `docs/decisions.md`
5. Component guides for areas being changed
6. Historical evidence only when a current gate depends on it

## Working principles

Keep policy and audit paths fail-closed. Treat all model-visible project content as untrusted. Distinguish implementation, automated tests, live provider evidence, and owner acceptance. Do not infer acceptance from source presence or green CI.

---

**Next:** Follow [AGENTS.md](AGENTS.md) and execute the current loop in [docs/BUILD-PLAN.md](docs/BUILD-PLAN.md).
