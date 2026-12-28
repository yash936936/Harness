# Current state

Updated 2026-12-29 against current main `0a41a236` (which includes B2 merge `0b43a272`). B1 PR #239 and B2 PR #240 are squash-merged; B2 final CI run #2544 passed all mandatory jobs on head `a5fc75a`. T2 passed. B3 PR #242 is open/draft with C9-C11 implementation work; its CI and feature acceptance remain pending. T1 browser acceptance remains deferred. History: [archive](archive/STATE-pre-2026-12-28.md) and [status.md](status.md).

## Where we are
Local research prototype. Build and 1,583 tests pass in an outside audit sandbox (2 git tests failed there because of sandbox git restrictions; 120 skipped). The user path does not yet work end to end: see [core fixes](specs/core-fixes.md). No browser, live model or Vercel acceptance.

## Next
B2 and T2 are complete. B3 C9-C11 are being implemented in PR #242. B4/B5 remain blocked pending owner approval of the revised D-121 proposal in PR #243. T1 browser acceptance remains deferred pending the owner-approved browser acceptance window.

## Waiting on the owner
- Review revised D-121 (multi-tier model orchestration) in PR #243; it remains PROPOSED and does not authorize B4/B5.
- Accept or change D-122 (external memory).

## Binding
D-110, D-117, D-118 unchanged. `COMMAND_TOOL` stays disabled. D-120: build first, test by feature afterwards.

---
**Next:** Return to [context.md](../context.md) before starting a new task.
