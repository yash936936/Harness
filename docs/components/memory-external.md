# Component: memory-external

> Area type: bundle. Location: `src/bundles/memory-external/`. This guide describes the current implementation.

## Purpose

Provides optional external memory through loopback-only AGM REST and MCP Streamable HTTP adapters. It owns consent, bounded retrieval, approval-gated writes and task recall status. It must not launch local processes or expose remote MCP tools directly to the model.

## Route (how control reaches it)

The coding profile installs `MemoryExternalService` after PolicyGates. When a separately consented endpoint is enabled, it injects bounded recall before orchestrator planning and registers only `memory_search` and `memory_write`. `ExternalMemorySetupService` is created by the local UI server and owns test/save/consent/enable/revoke/remove. The Settings UI uses authenticated local API routes in `src/server/external-memory-routes.ts`.

## Config surface and invariants

- External memory is disabled by default. Saving an endpoint does not grant consent or enable it.
- Only literal loopback IP endpoints `127.0.0.1` and `[::1]` are accepted. Remote DNS names, LAN addresses, HTTPS URLs, URL credentials, query strings and fragments are rejected.
- Redirects are rejected. AGM requests time out after three seconds and response bodies are capped at 256 KiB. Search results and MCP tool discovery are bounded.
- Credentials live in CredentialStore; SQLite stores only a credential reference. External-memory consent is separate from model-provider binding, host and project egress consent.
- Retrieved text is redacted, bounded and nonce-fenced as untrusted data. Search failure is visible and planning continues locally.
- `memory_write` is an external side effect and always requires owner approval. Optional task summaries are separately opt-in, idempotent by task ID and still require per-write approval.
- MCP uses Streamable HTTP only. No stdio transport or child process is launched.

## Known limits

- The initial setup supports one external-memory endpoint per project.
- AGM uses the Harness contract in `docs/specs/external-memory.md`; a real local AGM endpoint has not yet been tested.
- A real MCP server, browser acceptance and T5/T6 feature acceptance remain pending.
- See D-122.

<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/bundles/memory-external/agm-rest.ts` | `AGMRestConfig`, `AGMRestAdapter` | **(no header comment)** |
| `src/bundles/memory-external/index.ts` | `MemoryExternalService`, `name`, `apply`, `AGMRestAdapter`, `type AGMRestConfig`, `MCPHttpAdapter`, `type MCPHttpConfig` | **(no header comment)** |
| `src/bundles/memory-external/mcp-http.ts` | `MCPHttpConfig`, `MCPHttpAdapter` | **(no header comment)** |
| `src/bundles/memory-external/persistence.ts` | `ExternalMemoryStoredSettings`, `ExternalMemorySQLiteStore` | **(no header comment)** |
| `src/bundles/memory-external/setup.ts` | `ExternalMemorySetupService` | **(no header comment)** |
| `src/bundles/memory-external/types.ts` | `ExternalMemoryKind`, `ExternalMemoryHit`, `ExternalMemorySearchResult`, `ExternalMemoryWriteInput`, `ExternalMemoryWriteResult`, `ExternalMemoryAdapter`, `ExternalMemoryRuntimeConfig`, `ExternalMemoryError` | **(no header comment)** |

**Imports other areas:** `app-core`, `egress`

**Tests:** `test/external-memory.test.ts`

<!-- END GENERATED -->

---
**Next:** Return to [`context.md`](../../context.md).
