# Test plan (run after all build phases)

Run one row group at a time. A failure is fixed, gets a regression test, and the group is rerun before moving on. Use a fake model server and a temporary project; real providers only in A.

| Stage | Feature | Cases |
|---|---|---|
| T1 | C1 to C6 | Real web client against real server for every read route; fresh project; reload every route; restart with the tab open; type while a task runs |
| T2 | Find and continue | Unknown file path; secret and symlink paths refused; 10,000-file project stays bounded; follow-up task sees prior result |
| T3 | Approval and diff | 1 KB, 40 KB, 90 KB writes; approve, deny, expire, cancel; two tabs decide; content changed after snapshot is refused |
| T4 | Pool | Off path identical; 429 with and without Retry-After; 402; 401; timeout; all cooling; budget exhausted does not switch; no-consent entry never contacted; cancel while waiting; restart keeps exhausted; keys absent from logs and DTOs |
| T5 | AGM REST | Against a real local AGM: write, search, duplicate key, quarantined text, 429, server down, wrong key, hostile recalled text cannot approve or widen tools |
| T6 | MCP | Loopback enforced; redirect refused; unmapped tools hidden; oversized and malformed results |
| T7 | Hardening | No secret gives 403; second task queued; long Hindi history lists |
| T8 | Whole path | Browser test from start to diff with fake model; keyboard and mobile pass |

**A, owner acceptance:** one real provider plus one fallback, real AGM, a real repository. Record what ran, on which commit. Nothing else counts as acceptance.

## Current execution notes

- **T1 status: deferred.** B1's configured CI checks passed in PR #239 run #2505 on head `a80d363f311e9f546affb7c40c4e3729071400d8`. This does not satisfy T1's real-browser checks for every route reload, an open tab across server restart, or typing while a task runs. Browser testing remains pending under the owner's prior direction; do not mark T1 passed.
- **T5 status: pending.** Unit tests pass for AGM loopback validation, redirect refusal, API-key handling, response bounds, idempotent writes, persistence, consent lifecycle and orchestrator recall. Real local AGM acceptance (write/search/duplicate/quarantine/429/server-down/wrong-key) has not run.
- **T6 status: pending.** Unit tests pass for literal loopback validation, distinct tool mapping, Streamable HTTP-only implementation and untrusted result fencing. Real MCP server acceptance, redirect/oversize integration tests and browser acceptance have not run.
- **T2 status: passed.** B2 PR #240 final CI run #2544 passed the temporary-project cases: an agent discovers an unknown file path and edits it; secret and symlink paths are excluded; a 10,001-entry project remains within the 10,000-entry traversal cap and 12,000-character output bound; a follow-up task receives the prior result; fork cutoffs and nested fork history are respected. The same run passed the four-platform test matrix.

---
**Next:** Return to [context.md](../context.md) before starting a new task.
