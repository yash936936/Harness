## 2026-12-02 D-110/D-117 reachability classification — PR #213 follow-up

**Snapshot:** main `064a9d2388fbc823df79c5fe4dd9c475eb6e33dc`; audit changes are on PR #213 branch and are not yet CI-verified or merged.

Confirmed source call graph:
- Built-in `profile-coding` and `profile-minimal` do not register the host `Subprocess` service and reject attempts to configure it (PR #159). The CLI also hard-filters command execution.
- Remaining direct source consumers are `src/bundles/sandbox-crabbox/index.ts` and `src/bundles/retrieval-grep/index.ts`. Crabbox remains permanently held under D-110 and is not registered by either built-in profile. RetrievalGrep is not registered by the coding profile; host-backed retrieval configuration is rejected. Generic bundles remain exported, so downstream direct construction is still an open reachability boundary.
- `src/bundles/tools-local/command.ts` delegates only to the selected `Sandbox.run()` seam; it does not spawn a host process. The Git configuration probe uses the sandbox seam.
- `scripts/ci/secret-scan.mjs` invokes `git ls-files` only in the GitHub Actions secret-scan job. Test-only child processes exercise cross-process SQLite/session-log behavior and are CI regression fixtures, not runtime tool paths.
- `scripts/architecture-reservation-baseline.ts` uses worker processes for its concurrency benchmark and now rejects execution unless `CI=true`. `scripts/architecture-retrieval-memory-baseline.ts` now uses deterministic fixture candidates and no longer constructs host Subprocess/RetrievalGrep.
- PR #213 retires the desktop Electron/Tauri benchmark entrypoints and Windows environment diagnostic, removes desktop package scripts, and fail-closes the legacy Tauri/paused-lock wrappers. The separate D-109 Git provenance CLI requires `HARNESS_REMOTE_SANDBOX=1`; this is an explicit invocation gate, not an isolation boundary.
- `scripts/smoke-vercel-sandbox.ts` is a separate explicitly opted-in remote provider smoke test; it is not a host subprocess fallback and remains deferred until final owner-authorized acceptance.

Remaining:
- Trace indirect construction/imports of generic Subprocess, RetrievalGrep, Crabbox, and downstream custom profile wiring across all packages and test helpers.
- Confirm no runtime route can register the generic Subprocess service outside the two built-in profile guards.
- Reconcile PR #209/#211/#213 against current main; all three branches diverged. The current PR #213 head has no fresh GitHub Actions run because the branch needs base reconciliation. Do not treat run #1712 on the old head as verification.
- Approved append-only event-log synchronization remains pending. Keep COMMAND_TOOL disabled and defer all live Vercel acceptance.

---

[object Object]