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
- `readRange()` on the JSONL store accepts a persisted byte offset and a maximum byte budget. It validates that offsets land on newline record boundaries, parses only the requested sequence window, and caps each read batch at 4 MiB.
- `peekLastSeq()` reads only a bounded tail window without repairing the log or scanning historical records; UI catch-up uses it to decide whether the indexed projection has reached the source tail. A missing source file is an error, not an empty-session result.

## Known limits

- The log is an audit trail, not a tamper-proof external ledger.
- Cross-process safety depends on the local filesystem and lock semantics.
- The append queue limit is per process and per session. It does not coordinate queue capacity across processes.
- Redaction only covers registered secrets and configured redactors.
- Stores that do not implement bounded `readRange()` fail closed; `SessionLog` never falls back to materializing the complete history for a range request.
- The UI session projection persists JSONL byte checkpoints and reconciles at most 1,000 events and 4 MiB per batch. Existing rows without checkpoints cannot be cold-backfilled and remain unavailable for continuation until a supported recovery path exists.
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
