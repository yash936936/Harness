# Current state

Updated 2026-12-29 against current main `0a41a236` (which includes B2 merge `0b43a272`). B1 PR #239 and B2 PR #240 are squash-merged; B2 final CI run #2544 passed all mandatory jobs on head `a5fc75a`. T2 passed. B3 PR #242 CI run #2686 passed all mandatory jobs on head `9a553124`; C9-C11 are built. Browser feature acceptance remains pending. T1 browser acceptance remains deferred. History: [archive](archive/STATE-pre-2026-12-28.md) and [status.md](status.md).

## Where we are
Local research prototype. Build and 1,583 tests pass in an outside audit sandbox (2 git tests failed there because of sandbox git restrictions; 120 skipped). The user path does not yet work end to end: see [core fixes](specs/core-fixes.md). No browser, live model or Vercel acceptance.

## Next
B2, T2 and B3 are built. B3 feature acceptance remains pending under T3; T1 browser acceptance remains deferred. D-121 was approved by the owner on 2026-12-29 in PR #243 (mandatory CI passed). B4 M1-M5 are implemented on `feat/buildplan-b4-model-pool-core-2026-12-29-v2`; required PR-head CI passed in run #2812 on Ubuntu/Windows Node 20/22, including the separate escalation and SessionLog dependency fixes; B4 is built, not tested. B5 M6-M8 remain.

## B4 M1-M5 progress

The model-pool registry and strict config contract are being implemented on `feat/buildplan-b4-model-pool-core-2026-12-29-v2` (draft PR #246 stacked on B3). M1 registers a disabled-by-default `ctx.modelPool` service without changing `ctx.llm.complete()`. M2 adds an injected-clock provider health state machine with bounded cooldown, quota reset, blocked states and no-switch error classes. M3 adds deterministic tier/role/capability/data/consent-aware selection and a bounded one-attempt-per-entry failover runner with cancellation-aware waits. M4 adds per-entry rate limits, token/USD reservations, actual-usage settlement and append-only session-log attempt records. M5 adds optional shared SQLite provider-health restoration and cross-process task/day token and USD reservations on the canonical migration ledger. Reservation TTL, actual-usage settlement and completed-task cleanup are bounded. Local inference is not included under D-117.

## B5 M6-M8 progress

Provider setup now has a dedicated `ModelPoolProviderSetupService`, project-scoped SQLite metadata/settings, legacy single-provider migration, separate provider-binding/host/project-egress consent, runtime provider registration and revocation, and authenticated local API routes. The Setup page includes Small/Medium/Large provider testing, explicit consent confirmation, and a bounded provider status list. Credentials remain in CredentialStore and never enter browser storage or persisted provider metadata.

PR #249 is stacked on B4 PR #246. CI run #2780 passed typecheck, lint, UI build, dependency/security and docs checks but failed six tests. The fixes are committed and need a fresh PR-head run. The earlier run #2777 failed on type/lint/docs issues, which have been corrected but require a fresh green run. B5 PR #249 is on the clean current B4 base; its required CI is pending. B5 is not built or tested yet. Live provider acceptance and browser T1 remain deferred.

## Waiting on the owner
- Review or change D-122 (external memory).

## Binding
D-110, D-117, D-118 unchanged. D-117 still excludes local inference from D-121; local models require a separate owner decision. Provider binding consent and project-host consent remain separate. `COMMAND_TOOL` stays disabled. D-120: build first, test by feature afterwards.

---
**Next:** Return to [context.md](../context.md) before starting a new task.
