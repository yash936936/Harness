# Current state

Updated 2026-12-29 against main `140c7d0a`. B1 is built on `fix/buildplan-b1-core-unblock-2026-12-29`; PR #239 remains open; latest CI run #2505 passed all mandatory jobs on head `a80d363`. B2 implementation is in PR #240 on `feat/buildplan-b2-agent-work-2026-12-29`; CI run #2530 found a stale generated LocalTools inventory; corrected in the current branch. Final CI rerun is pending. T1 browser acceptance remains deferred. History: [archive](archive/STATE-pre-2026-12-28.md) and [status.md](status.md).

## Where we are
Local research prototype. Build and 1,583 tests pass in an outside audit sandbox (2 git tests failed there because of sandbox git restrictions; 120 skipped). The user path does not yet work end to end: see [core fixes](specs/core-fixes.md). No browser, live model or Vercel acceptance.

## Next
Verify B2 PR #240 CI, review C7/C8 regressions, then run T2 in [TEST-PLAN.md](TEST-PLAN.md). T1 browser acceptance remains deferred pending the owner-approved browser acceptance window.

## Waiting on the owner
- Accept or change D-121 (model pool) and D-122 (external memory).

## Binding
D-110, D-117, D-118 unchanged. `COMMAND_TOOL` stays disabled. D-120: build first, test by feature afterwards.

---
**Next:** Return to [context.md](../context.md) before starting a new task.
