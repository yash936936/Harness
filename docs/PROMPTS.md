# Builder prompts

Paste the common block, then one batch line.

## Common
You are building Harness. Read `context.md`, `AGENTS.md`, `docs/STATE.md`, then the spec named below. Build only the listed items. Follow D-117: no host subprocess. Do not weaken policy, approval or audit code. New feature tests are written in the test stage (D-120); existing typecheck, lint and tests must stay green. Return complete diffs, what you did not finish, and "NOT RUN" for anything you did not run. Raise a "Contract concern" instead of changing a spec.

## Batches
- **B1:** items C1 to C6 in `docs/specs/core-fixes.md`.
- **B2:** C7 and C8. State the session schema migration before coding it.
- **B3:** C9 to C11. Approval must stay bound to the exact content hash.
- **B4:** M1 to M5 in `docs/specs/model-pool.md`.
- **B5:** M6 to M8.
- **B6:** E1 to E5 in `docs/specs/external-memory.md`.
- **B7:** E6 to E8.
- **B8:** C12 to C15.

---
**Next:** Return to [context.md](../context.md) before starting a new task.
