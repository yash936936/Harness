# Component: local-api

> Area type: support. Location: `src/server/`. This guide describes the loopback transport and `harness ui` process lifecycle.

## Purpose

Provides a small HTTP transport for a local browser client. It binds only to IPv4 loopback, rejects unexpected Host and Origin values, disables CORS, and requires a process-local token for every API route except a one-time-secret session bootstrap endpoint; mutations additionally require exact same-origin validation. It does not create or replace Harness services.

## Route

The `harness ui` CLI command boots the coding profile once, serves the built `dist/web` assets from the same origin, and calls `start()` and later `stop()`. Health, capabilities, and session-token routes are built in. The CLI exposes health, capabilities, configured provider inventory, a read-only tool catalog, bounded process-local tool activity metadata, model-egress status, asynchronously refreshed LLM budget status, and active-profile doctor diagnostics including local limiter state. Provider setup routes support OpenAI/OpenRouter one-off tests, saves, consent grants/revocations, and deletion. Provider setup events are appended to the project-local `.harness/provider-setup-events.jsonl` audit log. The UI exposes durable task and approval workflows; indexed session discovery, safe event pages, resume and bounded fork; bounded episodic-memory pages and process-local automatic-compaction status; governed project metadata/file listing/code search; read-only workspace lifecycle and snapshot metadata; and human-label evaluation readiness. Settings summarizes runtime and security state while provider/consent changes remain in Setup. Custom read routes are exact-path handlers. Mutation routes require a route-specific body validator and handler.

## Config surface and invariants

- Default request body limit: 16 KiB. Maximum configurable body: 1 MiB.
- Default response limit: 256 KiB. Maximum configurable response: 1 MiB.
- Static assets are served only from an explicitly configured absolute build directory, with SPA fallback, no-follow bounded reads, path containment checks, hidden-file rejection, a restrictive CSP, and an 8 MiB per-asset default ceiling.
- Default concurrency limit: 16 active requests.
- Default rate limit: 600 requests per rolling minute.
- The listener binds to `127.0.0.1`; it does not accept a configurable network interface.
- Host must exactly match the bound loopback address and port.
- A supplied Origin must exactly match the loopback origin. Mutation routes always require it.
- The CLI prints a cryptographically random 256-bit bootstrap secret once at startup. `POST /api/v1/session` requires exact same-origin and exchanges that secret once for a process-local session token; replay and legacy `GET /api/v1/session` are rejected. Every other API route requires `x-harness-session`, compared with the process token using constant-time comparison. The browser stores the resulting token in same-origin `localStorage` shared across browser tabs so reloads do not consume the bootstrap secret again.
- Mutation routes additionally require an exact same-origin Origin header. Read routes are loopback-only and token-protected; this is process-local access control, not user identity or tenant authentication.
- No CORS headers are emitted. Responses are no-store and use `nosniff`.
- Response objects are depth-, node-, collection-, and string-bounded; an exact case-insensitive list of secret field names (including normalized hyphen/underscore variants) is removed before the active profile's redactor runs. Budget `tokens` and the diagnostic `credentials.active` source are preserved. The sanitizer caps strings at 16,000 characters and arrays/objects at 100 entries; the serialized response still has a 256 KiB default ceiling. Task and project DTOs expose explicit text-truncation flags; evaluation readiness returns at most 100 label details plus full aggregate counts.
- Read-route query strings are accepted only after a 2 KiB total ceiling, eight-parameter ceiling, duplicate-key rejection, 32-character key ceiling, and 1 KiB per-value ceiling. Built-in health/capability/session routes, mutation routes, and static assets reject query strings. Route handlers validate their own parameter names and values.
- Tool activity is a 100-entry in-memory snapshot with no inputs/outputs. The memory episode route returns at most 40 indexed episodes per request, with bounded field lengths and source session/event-sequence references. The UI uses 25-item pages. The memory path is project-local at `.harness/memory`; compaction status is explicitly process-local and automatic-only.
- Session discovery uses the SQLite session index and bounded event pages. The JSONL log remains the source of truth; historical sessions are not automatically cataloged. On-demand detail/event reads reconcile at most 1,000 missing events and 4 MiB per batch from persisted JSONL byte-offset checkpoints; uncheckpointed legacy projections and stores without bounded range reads fail closed instead of scanning or materializing the full source history. Session detail compares the indexed sequence with a bounded read-only source-tail cursor, and continuation/default fork stays disabled until they match. The rebuildable projection is capped at 1,000 events per session, 20,000 events per project, and 5,000 indexed sessions per project; event pages disclose the retained-history boundary. Event summaries are allowlisted metadata only.
- Route handlers remain responsible for service-level authorization, domain validation, policy gates, and bounded pagination.

## Known limits

- The CLI now starts the server and serves built assets, but the process still requires `npm run build:ui` first.
- Sandbox-provider egress status/consent is not exposed. Workspace views are metadata-only; transfer, restore, conflict resolution, cleanup and atomic apply are blocked until provider capabilities are accepted. Do not substitute model egress for sandbox consent.
- Task creation uses the active orchestrator but excludes host process, project list and project search tools from the task's allowed tool set. One task runs at a time per project; up to 100 additional tasks wait in FIFO order. Queued tasks are marked interrupted on restart rather than replayed. The browser has no arbitrary tool-call or shell endpoint.
- Task-list pages return 256-character text previews (maximum 50 records); task detail returns the full bounded stored text. This keeps multilingual task lists under the 256 KiB response ceiling without truncating the detail view.
- Approval decisions are policy-owned, compare-and-set, owner-scoped and expiring. A single UI process per project is enforced while the UI server is active; shutdown stops task intake, drains in-flight creation requests, aborts and drains task workers, then disposes the event projection.
- Evaluation exposes human-label and session-provenance readiness only. Scorer execution and score details remain disabled under D-109/D-117; no durable evaluation run-history store is available in the coding profile.
- Doctor diagnostics report the active `BudgetGate`, credential backend, model egress, configured providers, and local limiter state. Shared SQLite limiter usage across processes is not exposed.
- Provider setup supports OpenAI and OpenRouter only. It stores credentials through the existing keychain-first/file-fallback credential-store implementation under a project-namespaced key. Its append-only JSONL audit records started/succeeded/failed test, save, consent, revoke, and delete outcomes; it accepts no API key or free-form provider error fields, uses a project-local no-follow append under a cross-process file lock, and stops appending at 8 MiB rather than rotating or deleting history. The default project identity combines a safe directory label with a SHA-256 suffix of the resolved project-root string. It requires a successful one-off test and separates provider-binding consent from project model-egress consent. Saving requires a restart before the new provider is registered and its host allowlist is active. Project consent can be renewed only when binding consent remains and the host is already on the active allowlist.
- No profile currently registers AppCore. Do not construct parallel AppCore, BudgetGate, CredentialStore, or EgressPolicy instances.
- Browser-origin and browser accessibility acceptance remain pending by owner instruction.
- The one-time startup secret prevents another local process from obtaining the API token by forging `Origin`; the resulting tab-scoped token is not user authentication or a multi-user identity system. The secret is printed to the terminal once and is not recoverable from the API.
- See `docs/WEB-UI-ROADMAP.md`, D-110, D-117, and D-119.

---
**Next:** Return to [`context.md`](../../context.md).

- The UI-instance lock serializes browser UI ownership per project. It does not change the shared SQLite architecture for other Harness process types. Pending approvals remain owner-scoped; startup does not invalidate another live owner's pending decisions, and stale approvals expire through their configured TTL.
