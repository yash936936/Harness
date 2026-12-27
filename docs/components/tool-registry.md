# Component: tool-registry

> Area type: bundle. Location: `src/bundles/tool-registry/`. Generated source details are maintained by `npm run docs:components`.

## Purpose

Owns the single execution boundary for registered tools. It validates and normalizes inputs, enforces caller grants and required call order, invokes policy hooks, runs the tool, scans and bounds results, and records audit events.

The service remains one module because these stages form one enforcement choke point. Type contracts and errors live in `types.ts`.

## Route

Profiles install `ToolRegistry`. Tool-producing bundles register definitions through `ctx.tools.register()`. The agent loop and orchestrator execute only through `ctx.tools.call()`. The local UI may read `ctx.tools.activity()` for a bounded, process-local metadata snapshot; it never exposes call inputs, outputs, or session payloads.

## Config and invariants

- `maxOutputChars` bounds tool output. Strings are clipped directly; plain objects and arrays are serialized incrementally and stop visiting values at the character budget, with additional 10,000-node and 32-level traversal caps. Non-plain or unserializable objects use a bounded placeholder instead of invoking custom stringifiers.
- Tool definitions and schemas are cloned/frozen at registration. Call inputs are cloned/frozen before policy and execution.
- `list(limit)` supports a bounded catalog read with a limit from 1 to 1,000; the UI uses a 100-entry cap and exposes summaries only.
- `activity(limit)` returns the newest completed-call metadata, newest first, with a limit from 1 to 100. The in-memory ring retains at most 100 records and resets on process restart. Records contain only timestamp, tool name, action class, outcome, and error kind.
- The original input and any canonical normalized input are logged.
- `allowedTools` and `requiredToolSequence` are enforced before policy hooks and execution.
- Hooks run serially. A pre-hook failure blocks execution; a post-hook failure withholds output.
- Log failures are infrastructure failures, not recoverable tool results.

## Known limits

- JSON schema validates shape, not operation safety; policy gates remain authoritative.
- Action-class meaning is enforced by the policy bundle.
- Output limits count characters, not tokens.
- Scripted tests do not prove live-model behavior or live cloud acceptance.
- The UI exposes a bounded read-only catalog and process-local metadata-only activity feed; it does not expose `ctx.tools.call()` or arbitrary tool execution.
- Activity metadata is ephemeral and does not replace the append-only session audit log. It intentionally omits inputs, outputs, actor IDs, session IDs, and approval payloads.
- Commands remain unavailable through the CLI until D-118 workspace transfer, result synchronization, lifecycle audit, and policy integration are complete.

<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/bundles/tool-registry/index.ts` | `ToolRegistryConfig`, `ToolRegistry`, `name`, `apply` | **(no header comment)** |
| `src/bundles/tool-registry/types.ts` | `ActionClass`, `RequiredToolSequence`, `ToolContext`, `ToolDefinition`, `ToolInfo`, `ToolErrorKind`, `ToolActivitySummary`, `ToolResult`, `ToolCallEvent`, `ToolResultEvent`, `ToolDeniedError`, `ToolRegistrationError` | What kind of side effect a tool has. `bundle-policy-gates` (Phase 5) gates on |

**Imports other areas:** (none)

**Tests:** `test/tool-registry.test.ts`

<!-- END GENERATED -->

---
**Next:** Return to [context.md](../../context.md).
