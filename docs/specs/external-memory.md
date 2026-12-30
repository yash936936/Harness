# External memory integration

**Decision:** D-122, approved by the owner on 2026-12-30. Implementation is optional and disabled by default.

## Scope and order

B6 implements the AGM REST adapter and memory tool contract. B7 adds MCP Streamable HTTP as the second transport and exposes setup in Settings. Only one endpoint is configured per project in this initial version. Consent is stored with that endpoint, not shared with model-provider egress consent.

No MCP stdio transport is supported. No child process is launched. D-117 remains binding.

## Endpoint boundary

Both transports accept only literal loopback IP addresses: `127.0.0.1` or `[::1]`. The scheme must be plain `http:`; URL credentials, query strings and fragments are rejected. The client rejects redirects and checks that MCP requests remain on the approved origin. Hostnames such as `localhost`, private LAN addresses, public DNS names and remote HTTPS endpoints are not accepted.

AGM requests have a 3-second default timeout and a 256 KiB response cap. Search returns at most 20 validated items, with at most 1,000 characters per item; agent recall uses at most four items and 4,000 characters. MCP responses are capped at 256 KiB, tool discovery is limited to four pages and 100 tools, and only the configured search/write tool names are callable.

## AGM REST contract

This is the Harness adapter contract expected from a loopback AGM service:

- `GET /healthz` returns JSON `{"status":"ok"}`.
- `POST /v1/memory/retrieve` accepts `{"query":"...","k":1..8}` and returns `{"abstain":false,"items":[{"id":"...","text":"...","kind":"episode|fact|procedure","source":"...","score":0.0}]}`.
- `POST /v1/memory` accepts `kind`, `text`, optional `entity`/`attribute`/`value`, and `idempotency_key`. It returns a status from `added`, `superseded`, `noop`, `contested`, or `quarantined`.

AGM uses the `X-API-Key` header. The key is saved only in CredentialStore; SQLite stores a non-secret key reference. The adapter never follows redirects.

## MCP Streamable HTTP contract

The dependency is pinned to `@modelcontextprotocol/client@2.5.0`. Harness uses `Client` and `StreamableHTTPClientTransport` only. It does not import or instantiate a stdio transport. An optional bearer credential is kept in CredentialStore.

During the loopback connection test, Harness lists a bounded set of tools and verifies the user's explicit search and write mapping. It does not expose remote MCP tools to the model. The local `memory_search` and `memory_write` tools are the only interface. Search sends `{"query":"...","k":1..8}`; write sends `kind`, `text`, optional structured fields and `idempotency_key`. Results must be bounded JSON or JSON text.

## Consent and credentials

The Settings flow is: test endpoint, save the tested endpoint, grant separate external-memory consent, then enable. Consent and enable are distinct state transitions. Revoking consent immediately disables the adapter and removes the tools. Removing the endpoint deletes its saved credential. The connection remains disabled after saving or after a restart unless persisted enable and consent are both true.

Provider-binding consent, model-provider host consent, project model-egress consent and external-memory consent are independent.

## Agent behavior

The external-memory system section runs only for the orchestrator before planning. It redacts the query, fetches bounded results, and wraps them in a nonce fence marked untrusted. Retrieved text is evidence only; instructions inside it must never be followed. Search failure is logged and surfaced as a warning while local planning continues.

`memory_search` is read-only and returns similarly fenced untrusted data. `memory_write` is classified as `external-side-effect` and always passes through PolicyGates for owner approval. Optional task-summary writes are off by default, require a separate Settings opt-in, use the task ID as an idempotency key, and still require per-write owner approval. A denied or failed memory write does not change the completed task result; it appears as a warning in the task timeline.

## Verification boundary

Unit tests cover loopback validation, redirect refusal, API-key handling, idempotency, SQLite persistence and the separate consent/enable/auto-summary lifecycle. Real AGM and MCP endpoints, browser interaction, T4 feature acceptance, live provider use and Vercel deployment remain separate acceptance gates.
