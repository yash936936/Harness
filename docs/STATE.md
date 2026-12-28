# Current state

Updated 2026-12-29 against current main `0a41a236` (which includes B2 merge `0b43a272`). B1 PR #239 and B2 PR #240 are squash-merged; B2 final CI run #2544 passed all mandatory jobs on head `a5fc75a`. T2 passed. B3 PR #242 is open; corrected C9-C11 implementation is on head `62403c975ef2cde1d38c8e628966d3a1be2cc857`, with CI run #2678 in progress. T1 browser acceptance remains deferred. D-121 was approved by the owner on 2026-12-29 in PR #243; its current-head CI run #2669 passed. B4 M1 configuration and registry contracts are being implemented on `feat/buildplan-b4-model-pool-core-2026-12-29`. History: [archive](archive/STATE-pre-2026-12-28.md) and [status.md](status.md).

## Where we are
The local research prototype has B1 and B2 complete. B3 has implementation work in PR #242, pending full CI and feature acceptance. B4 M1 is in progress; B4 M2-M5 and B5 M6-M8 remain. D-121 is approved but its PR #243 is not merged. No browser, live model-provider or Vercel acceptance is claimed.

## Next
1. Complete B3 CI and feature-level verification; keep T1 browser acceptance pending.
2. Complete B4 M1-M5: strict model registry/configuration, deterministic routing, bounded failover/escalation, per-entry rate/budget accounting and durable health state.
3. Complete B5 M6-M8: provider credentials and runtime registration, consent/host controls, setup UI and task/queue visibility.
4. Keep D-122 external-memory work separate.

## Waiting on the owner
- Review or revise D-122 (external memory).
- Provide an approved browser acceptance window for T1 when ready.

## Binding
D-110, D-117 and D-118 remain unchanged. D-117 still excludes local inference from D-121; enabling local models requires a separate owner decision. `COMMAND_TOOL` stays disabled. D-120: build first, test by feature afterwards.

---
**Next:** Return to [context.md](../context.md) before starting a new task.
