# Current state

Updated 2026-12-29 against main `140c7d0a`. B1 implementation is in progress on `fix/buildplan-b1-core-unblock-2026-12-29`; PR #239 is open; CI run #2500 is in progress. B1 remains unverified. History: [archive](archive/STATE-pre-2026-12-28.md) and [status.md](status.md).

## Where we are
Local research prototype. Build and 1,583 tests pass in an outside audit sandbox (2 git tests failed there because of sandbox git restrictions; 120 skipped). The user path does not yet work end to end: see [core fixes](specs/core-fixes.md). No browser, live model or Vercel acceptance.

## Next
B1 in [BUILD-PLAN.md](BUILD-PLAN.md).

## Waiting on the owner
- Accept or change D-121 (model pool) and D-122 (external memory).

## Binding
D-110, D-117, D-118 unchanged. `COMMAND_TOOL` stays disabled. D-120: build first, test by feature afterwards.

---
**Next:** Return to [context.md](../context.md) before starting a new task.
