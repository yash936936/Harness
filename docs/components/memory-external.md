# memory-external

Optional external memory adapters and policy-gated agent integration.

## Runtime

- `AGMRestAdapter`: loopback-only REST adapter with redirect refusal, timeout, bounded response parsing, result validation and idempotent writes.
- `MCPHttpAdapter`: official Streamable HTTP client pinned to `@modelcontextprotocol/client@2.5.0`; only user-mapped search/write tools are called. No stdio transport.
- `MemoryExternalService`: installs an orchestrator-only pre-plan recall section, local `memory_search` read-only tool and `memory_write` external-side-effect tool. Retrieved text is redacted, bounded and nonce-fenced as untrusted data.
- `ExternalMemorySQLiteStore`: persists endpoint metadata and separate consent/enable state on the canonical project SQLite migration ledger. Secrets remain in CredentialStore.
- `ExternalMemorySetupService`: tests, saves, enables, revokes and removes the single configured endpoint for a project.

## Local API

- `GET /api/v1/external-memory`: bounded status only; never returns credentials.
- `POST /api/v1/external-memory/test`: tests a loopback endpoint without sending project content.
- `POST /api/v1/external-memory/save`: saves a successful test result; does not grant consent or enable it.
- `POST /api/v1/external-memory/consent/grant` and `/consent/revoke`: explicit endpoint consent.
- `POST /api/v1/external-memory/enable`, `/auto-write`, and `/remove`: enable, separately opt in to task summaries, or delete the connection.

## Safety and limits

External memory is off by default. Only literal loopback IPs are accepted; redirects and remote hosts are rejected. API keys are stored in CredentialStore, never in SQLite or browser DTOs. External-memory consent is separate from model-provider egress. Every memory write requires owner approval. Task summaries are opt-in, idempotent per task and still require approval. MCP stdio and host process launch are prohibited.

See [external-memory.md](../specs/external-memory.md) for the adapter contract and acceptance boundaries.
