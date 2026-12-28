# Current state

Updated 2026-12-29 against main `0e0f573b`. B1 PR #239 is squash-merged; its latest CI run #2505 passed all mandatory jobs. B2 is in PR #240 on `feat/buildplan-b2-agent-work-2026-12-29`, synced to main by merge commit `572e57e`. PR CI run #2537 passed all mandatory jobs on head `1013159664ca4a1f7433d72ae07be1adcec37df8`; T2 passed. T1 browser acceptance remains deferred. History: [archive](archive/STATE-pre-2026-12-28.md) and [status.md](status.md).

## Where we are
Local research prototype. Build and 1,583 tests pass in an outside audit sandbox (2 git tests failed there because of sandbox git restrictions; 120 skipped). The user path does not yet work end to end: see [core fixes](specs/core-fixes.md). No browser, live model or Vercel acceptance.

## Next
B2 and T2 are complete. Next is B3 (C9–C11, review changes) in [BUILD-PLAN.md](BUILD-PLAN.md). T1 browser acceptance remains deferred pending the owner-approved browser acceptance window.

## Waiting on the owner
- Accept or change D-121 (model pool) and D-122 (external memory).

## Binding
D-110, D-117, D-118 unchanged. `COMMAND_TOOL` stays disabled. D-120: build first, test by feature afterwards.

---
**Next:** Return to [context.md](../context.md) before starting a new task.
