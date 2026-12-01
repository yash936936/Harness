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
- PR #177 adds hard bounds for retrieval-rank file lists, source bytes, line counts, per-file chunk generation, total prepared chunks, and prepared text bytes. PR #182 hard-caps semantic pending operations at 4096 and reindex batches at 1000; PR #215 lowers the production semantic reindex batch default to 256 while retaining the hard cap. PR #184 compacts the disposable semantic sidecar to live facts while preserving the append-only event log. Semantic reindex metadata scans and large-store/large-file memory evidence remain open.
- PR #179 centralizes likely-secret path detection across local tools and workspace-transfer validators, including Harness/Git/dependency internals. Provider-backed metadata enumeration rejects secret paths, symlinks, special files, case collisions, and paths resolving outside the workspace; PR #212 adds early local `maxEntries` enforcement after `readdir()`. PR #216 replaces the provider's SDK listing path with bounded remote `find -P workspace` streaming and incremental NUL-delimited parsing; full required CI passed in run #1675. PR #195 requires the Vercel `harness` user home to equal `/home/harness` at creation and reattachment.
- The VercelWorkspaceSessionProvider has fake-client tests but is not integrated with the coding profile or CLI. Its current task-workspace implementation requests `persistent: true`, contrary to D-118's explicit `persistent: false` requirement; DBG-185 tracks the required snapshot-checkpoint redesign. Main has provider-backed metadata-only enumeration with secret-path, symlink, special-file, case-collision, root-containment, and quota checks. PR #216 adds bounded provider streaming enumeration. PR #217 adds low-level no-follow byte reads, bounded Base64 log decoding, and streamed stdin writes to a mode-0700 `.harness-transfer` staging tree under `/home/harness`; full CI #1689 passed. PR #218 adds digest-only no-follow guest hashing, deterministic content-hashed manifest construction with aggregate quotas, fenced `VercelWorkspaceSessionProvider.createSnapshot()`, and durable `SQLiteWorkspaceSnapshotStore` persistence bound to the current owner, lease, and fencing token. Snapshot creation and live workspace enumeration/diff collection now acquire the SQLite `transferring` state before touching the sandbox, blocking command execution until the operation finishes. `running` remains reserved while a command is active. Once the provider confirms command completion and an immutable snapshot, SQLite may persist manifest/checkpoint metadata while the session is still `running`; this does not permit concurrent enumeration or snapshot creation. Transfer enumeration still requires `transferring`. Full CI on the latest branch head remains pending. Provider creation now persists an empty validated manifest and CAS-publishes checkpoint generation 1 under the creating fence before returning ready; successful commands now create a new immutable snapshot, hash and persist its manifest, and CAS-advance the checkpoint generation before returning success. Failed collection preserves the previous checkpoint and quarantines the workspace; checkpoint-based recovery remains pending. Provider-level `readSnapshotFile()` now restores the persisted snapshot into a unique deny-all sandbox and streams the selected manifest-bound file through the no-follow reader with per-chunk capability/fence checks and iterator-scoped cleanup. Manifest-based `collectChanges()` is now implemented under the transfer lock. `readChangeFile()` now streams create/modify files only after recomputing the base diff under the transfer lock and verifying the same size and SHA-256. Snapshot upload, staging cleanup/restart reconciliation, conflict-safe atomic apply, and live Vercel acceptance remain open. The staging tree is same-user data, so future apply must re-open and re-hash it. Provider-validated recovery/adoption is implemented by PRs #203-204; uncertain remote tag/snapshot reconciliation and cleanup after egress revocation remain open. COMMAND_TOOL must remain disabled.
- Model egress and sandbox egress require separate project consent and host allowlists. Sandbox network access is deny-by-default.
- D-116 D3 and D-109 remain the evaluation rule: three sessions are qualitative; scoring requires at least 10 genuine sessions, owner-authored good/bad labels, and a committed hash before scorer output.
- D-115 keeps this a sample/research prototype, with no distribution or release artifact.

PR #187 removed three unreferenced one-off documentation migration scripts. The current Git tree contains 372 tracked files; this is an inventory count, not proof of complete file review.

## Workspace transfer update (2026-12-02)

PR #218 now contains DBG-202 through DBG-204. Loop 13 adds exact-fence reconciliation for orphaned ephemeral operation sandboxes. Loop 14 adds validated full snapshot upload using bounded private staging, no-follow installation, complete tree verification, manifest persistence, and checkpoint CAS; full import is restricted to an empty checkpoint. Loop 15 adds conflict-safe incremental create/modify/delete apply in a disposable restore, with base-hash validation, no-follow guest operations, final-tree verification, and checkpoint generation CAS. Regression tests were added for these paths. Latest GitHub Actions run list is empty, so these changes are implementation-complete but not CI-verified. Loop 16 staging cleanup/restart reconciliation, cross-process stale-fence acceptance, whole-repository audit, and live Vercel acceptance remain pending. Live Vercel testing stays last; keep `COMMAND_TOOL` disabled.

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
