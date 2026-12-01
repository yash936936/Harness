# Harness project context

Read this file first, then follow [AGENTS.md](AGENTS.md). The current project state is in [docs/STATE.md](docs/STATE.md). Accepted owner decisions are in [docs/decisions.md](docs/decisions.md). Historical logs and plans are not current instructions.

## Project

Harness is a TypeScript multi-agent coding harness built on Cordis. It composes model access, tools, retrieval, memory, policy gates, sandbox providers, orchestration, and evaluation into profiles.

Repository: `yash936936/Harness`. Default branch: `main`.

## Current direction

The target is a governed coding agent that uses cloud-hosted model inference and runs development commands only in an explicitly selected remote cloud sandbox.

- D-110 keeps Docker/WSL/Crabbox S0 permanently held. S1 remains deferred.
- D-117 authorizes cloud-only command execution. No host execution, local subprocess fallback, or automatic local provider selection.
- D-118 selects Vercel Sandbox as the first cloud provider.
- PR #197 adds a source-level D-117 guard for direct `child_process` imports under `src/`; it does not close the complete indirect execution audit. PR #198 hard-caps semantic fact resources. PR #199 removes duplicate large-file retrieval allocations. PR #201 and #206 add deletion-heavy and multi-process semantic recovery/stress coverage. PR #202 records a 12 MiB retrieval memory benchmark with sampled-memory caveats.
- PRs #203-204 add provider-validated workspace recovery and SQLite adoption; PR #205 adds durable snapshot-to-manifest metadata and documents the SDK's full-file buffering limitation. PR #207 adds bounded metadata enumeration and stream primitives, but not provider byte transfer or result application. PR #208 adds `docs/script.md`.
- PR #209 is the active audit branch. Source head `d6d878ecdfec2785f74f50f06fe4545571775686` passed all 10 CI jobs in run `46556545479`, including the 1.1m-event semantic page benchmark. Source hardening adds process-wide same-path write serialization, parent revalidation after async edit comparison, guarded fallback/cleanup, `lstatSync()` dangling-symlink detection before recursive mkdir, and Windows ADS/device/invalid-path rejection. The semantic benchmark streams a 154.6 MB event history to disk and records 100k live facts after five delete/reinsert cycles. Cross-process writes and the narrow same-user check-to-syscall TOCTOU boundary remain documented (DBG-148/149/151). Latest docs/event-log head `f5589da2f04b48eb1a4d4541cd03aca57120be13` also passed all 10 mandatory jobs in run `46557280611`.
- PR #210 adds an in-memory semantic text-to-ID index and passed full CI run `46540968450`; it remains open and unmerged. PR #211 reduces a Windows Node 22 semantic sidecar compaction test from 1,200 to 900 updates after main CI run `46523165506` timed out at 60 seconds; its full matrix is pending.
- PR #177 adds hard bounds for retrieval-rank file lists, source bytes, line counts, per-file chunk generation, total prepared chunks, and prepared text bytes. PR #182 hard-caps semantic pending operations at 4096 and reindex batches at 1000. PR #184 compacts the disposable semantic sidecar to live facts while preserving the append-only event log. Semantic reindex metadata scans and large-store/large-file memory evidence remain open.
- PR #179 centralizes likely-secret path detection across local tools and workspace-transfer validators, including Harness/Git/dependency internals. This is a local validation guard only; provider-side file enumeration must still reject symlinks and special files. PR #195 requires the Vercel `harness` user home to equal `/home/harness` at creation and reattachment.
- The one-shot Vercel adapter and persistent VercelWorkspaceSessionProvider have fake-client tests, but neither is integrated with the coding profile or CLI. The workspace provider covers task-scoped session creation, fenced capability-checked command execution, and sandbox cleanup only. Byte transfer, conflict-safe result synchronization, provider-validated recovery, and live Vercel acceptance remain open. COMMAND_TOOL must remain disabled.
- Model egress and sandbox egress require separate project consent and host allowlists. Sandbox network access is deny-by-default.
- D-116 D3 and D-109 remain the evaluation rule: three sessions are qualitative; scoring requires at least 10 genuine sessions, owner-authored good/bad labels, and a committed hash before scorer output.
- D-115 keeps this a sample/research prototype, with no distribution or release artifact.

PR #187 removed three unreferenced one-off documentation migration scripts. The current Git tree contains 372 tracked files; this is an inventory count, not proof of complete file review.

## Source of truth

| Topic | Authoritative file |
|---|---|
| Agent instructions and security boundaries | `AGENTS.md` |
| Current state, blockers, and next work | `docs/STATE.md` |
| Append-only owner decisions | `docs/decisions.md` |
| Current implementation roadmap | `docs/ROADMAP.md` |
| Current task checklist | `docs/BUILD-PLAN.md` |
| User-triggered multi-loop task workflow | `docs/script.md` (run when the user says “run script.md”) |
| Component index and guides | `docs/components/README.md` and `docs/components/<area>.md` |
| Append-only technical findings | `docs/debug.md` |
| Command/review event history | `docs/logs/events.jsonl` |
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
**Next:** Follow [AGENTS.md](AGENTS.md).


## 2026-12-01 Phase 3 scaling evidence refresh

- CI #1392 passed the 100k-live-fact semantic page benchmark (25k deletions + 25k reinserts, 150k events). Cold sidecar rebuild p50/p95 3,610.508/3,678.053 ms; sampled RSS delta 28,139,520/31,985,664 bytes; warm 50-row pages p50/p95 22.042/22.956 ms, 20.475/24.950 ms, and 18.413/25.360 ms at cursors 49,999, 89,999, and 99,899. Source 26.35 MB; sidecar 9.97 MB.
- This reaches the 100k active-fact target but does not prove constant-memory identity indexing. The ID/text projection remains in memory; retained-history scaling and reindex metadata scans remain open. See DBG-153 and docs/architecture-contracts.md.
