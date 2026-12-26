# Component: tool-registry

> Area type: bundle. Location: `src/bundles/tool-registry/`. Generated source details are maintained by `npm run docs:components`.

## Purpose

Owns the single execution boundary for registered tools. It validates and normalizes inputs, enforces caller grants and required call order, invokes policy hooks, runs the tool, scans and bounds results, and records audit events.

The service remains one module because these stages form one enforcement choke point. Type contracts and errors live in `types.ts`.

## Route

Profiles install `ToolRegistry`. Tool-producing bundles register definitions through `ctx.tools.register()`. The agent loop and orchestrator execute only through `ctx.tools.call()`.

## Config and invariants

- `maxOutputChars` bounds tool output. Strings are clipped directly; plain objects and arrays are serialized incrementally and stop visiting values at the character budget, with additional 10,000-node and 32-level traversal caps. Non-plain or unserializable objects use a bounded placeholder instead of invoking custom stringifiers.
- Tool definitions and schemas are cloned/frozen at registration. Call inputs are cloned/frozen before policy and execution.
- `list(limit)` supports a bounded catalog read with a limit from 1 to 1,000; the UI uses a 100-entry cap and exposes summaries only.
- The original input and any canonical normalized input are logged.
- `allowedTools` and `requiredToolSequence` are enforced before policy hooks and execution.
- Hooks run serially. A pre-hook failure blocks execution; a post-hook failure withholds output.
- Log failures are infrastructure failures, not recoverable tool results.

## Known limits

- JSON schema validates shape, not operation safety; policy gates remain authoritative.
- Action-class meaning is enforced by the policy bundle.
- Output limits count characters, not tokens.
- Scripted tests do not prove live-model behavior or live cloud acceptance.
- The UI exposes only a bounded read-only catalog; it does not expose `ctx.tools.call()` or arbitrary tool execution.
- Commands remain unavailable through the CLI until D-118 workspace transfer, result synchronization, lifecycle audit, and policy integration are complete.

<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/bundles/tool-registry/index.ts` | `ToolRegistryConfig`, `ToolRegistry`, `name`, `apply` | **(no header comment)** |
| `src/bundles/tool-registry/types.ts` | `ActionClass`, `RequiredToolSequence`, `ToolContext`, `ToolDefinition`, `ToolInfo`, `ToolErrorKind`, `ToolResult`, `ToolCallEvent`, `ToolResultEvent`, `ToolDeniedError`, `ToolRegistrationError` | What kind of side effect a tool has. `bundle-policy-gates` (Phase 5) gates on |

**Imports other areas:** (none)

**Tests:** `test/tool-registry.test.ts`

<!-- END GENERATED -->

---
**Next:** Return to [context.md](../../context.md).
