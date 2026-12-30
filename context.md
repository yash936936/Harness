# Harness project context

Read this file first, then follow [AGENTS.md](AGENTS.md). The current project state is in [docs/STATE.md](docs/STATE.md). Accepted owner decisions are in [docs/decisions.md](docs/decisions.md). Historical logs and plans are not current instructions.

## Project

Harness is a TypeScript multi-agent coding platform built on Cordis. It composes model access, tools, retrieval, memory, policy gates, sandbox providers, orchestration, and evaluation into profiles.

Repository: `yash936936/Harness`. Default branch: `main`.

## Current direction

The target is a governed coding agent that uses cloud-hosted model inference and runs development commands only in an explicitly selected remote cloud sandbox.

- D-110 keeps Docker/WSL/Crabbox S0 permanently held. S1 remains deferred.
- D-117 authorizes cloud-only command execution. No host execution, local subprocess fallback, or automatic local provider selection.
- D-118 selects Vercel Sandbox as the first cloud provider.
- PR #177 adds hard bounds for retrieval-rank file lists, source bytes, line counts, per-file chunk generation, total prepared chunks, and prepared text bytes. PR #182 hard-caps semantic pending operations at 4096 and reindex batches at 1000. PR #184 compacts the disposable semantic sidecar to live facts while preserving the append-only event log. Semantic reindex metadata scans and large-store/large-file memory evidence remain open.
- PR #179 centralizes likely-secret path detection across local tools and workspace-transfer validators, including Harness/Git/dependency internals. Provider-backed metadata enumeration rejects secret paths, symlinks, special files, case collisions, and paths resolving outside the workspace; PR #212 adds early local `maxEntries` enforcement after `readdir()` while the SDK's initial listing allocation remains unbounded. PR #195 requires the Vercel `harness` user home to equal `/home/harness` at creation and reattachment.
- The persistent VercelWorkspaceSessionProvider has fake-client tests but is not integrated with the coding profile or CLI. Main has provider-backed metadata-only enumeration with secret-path, symlink, special-file, case-collision, root-containment, and quota checks. PR #212 adds exact root/entry realpath identity (including in-root symlink-swap rejection), hard-link exclusion via `nlink === 1`, and early local `maxEntries` rejection after `readdir()`; the SDK's initial array allocation remains unbounded. No provider byte reader/writer, actual-byte hash/manifest production, conflict-safe apply, or live Vercel acceptance exists. Provider-validated recovery/adoption is implemented by PRs #203-204; uncertain remote tag/snapshot reconciliation and cleanup after egress revocation remain open. COMMAND_TOOL must remain disabled.
- Model egress and sandbox egress require separate project consent and host allowlists. Sandbox network access is deny-by-default.
- D-116 D3 and D-109 remain the evaluation rule: three sessions are qualitative; scoring requires at least 10 genuine sessions, owner-authored good/bad labels, and a committed hash before scorer output.
- D-115 keeps this a sample/research prototype, amended by D-123 to allow a tagged source release.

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
| Feature specs | `docs/specs/core-fixes.md`, `docs/specs/model-pool.md`, `docs/specs/external-memory.md` |
| Test stages | `docs/TEST-PLAN.md` |
| Builder prompts | `docs/PROMPTS.md` |
| AGM suggestions | `docs/AGM-RECOMMENDATIONS.md` |
| Superseded plans | `docs/archive/` |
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
- PR #179 centralizes likely-secret path detection across local tools and workspace-transfer validators, including Harness/Git/dependency internals. This is a local validation guard only; provider-side file enumeration must still reject symlinks and special files. PR #195 requires the Vercel `harness` user home to equal `/home/harness` at creation and reattachment.
- The one-shot Vercel adapter and persistent VercelWorkspaceSessionProvider have fake-client tests, but neither is integrated with the coding profile or CLI. The workspace provider covers task-scoped session creation, fenced capability-checked command execution, and sandbox cleanup only. Byte transfer, conflict-safe result synchronization, provider-validated recovery, and live Vercel acceptance remain open. COMMAND_TOOL must remain disabled.
