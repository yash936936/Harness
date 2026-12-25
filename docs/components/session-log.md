# Component: session-log

> Area type: bundle. Location: `src/bundles/session-log/`. This guide describes the current implementation.

## Purpose

Persists ordered session events as JSONL and exposes append, read, replay, resume, list, and fork operations. It is the audit record for model-visible inputs, tool calls, approvals, and run outcomes.

## Route (how control reaches it)

Profiles install the service as `ctx.log`. Bundles append events through the service rather than writing session files directly. The service delegates persistence to a configured store and serializes in-process appends with a configurable per-session outstanding-work limit; completed queue entries are released. File-backed stores also use cross-process locking.

## Config surface and invariants

- The configured path selects the session directory.
- `maxPendingAppends` bounds outstanding appends per session, including the active append. It defaults to 1024 and must be a positive safe integer; overflow is rejected rather than queued indefinitely.
- The in-process sequence cache is an LRU capped at 256 sessions. Evicted entries are reloaded from the store.
- Session IDs are validated before file access.
- Session file and lock paths reject symlinked parent directories as well as symlinked final files.
- Event sequence numbers are monotonic per session.
- Redactors are applied before payloads are persisted.
- Torn trailing records are handled by the file store's recovery logic; malformed interior records remain errors.
- Forking copies a bounded event prefix into a new session and leaves the source unchanged.
- `readRange()` avoids materializing unrelated event objects, but the JSONL implementation still scans from the beginning of the file to reach a later sequence. It is not a bounded-I/O paging primitive.

## Known limits

- The log is an audit trail, not a tamper-proof external ledger.
- Cross-process safety depends on the local filesystem and lock semantics.
- The append queue limit is per process and per session. It does not coordinate queue capacity across processes.
- Redaction only covers registered secrets and configured redactors.
- Do not expose `readRange()` as a browser pagination endpoint until the store supports bounded offset/index reads or a strict byte-bounded scan with an explicit failure limit.
- See D-044 and the session-log evidence in `docs/status.md`.

<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/bundles/session-log/index.ts` | `SessionLogConfig`, `SessionLog`, `name`, `apply`, `JsonlStore`, `MemoryStore` | **(no header comment)** |
| `src/bundles/session-log/store.ts` | `assertValidSessionId`, `MemoryStore`, `JsonlStore` | **(no header comment)** |
| `src/bundles/session-log/types.ts` | `SessionEvent`, `ForkOrigin`, `SessionStore` | One immutable entry in a session's append-only log. |

**Imports other areas:** (none)

**Tests:** `test/session-log-multiprocess.test.ts`, `test/session-log.test.ts`

<!-- END GENERATED -->

---
**Next:** Return to [`context.md`](../../context.md).
