# Harness Web UI Architecture

Status: phased implementation across stacked PRs #230, #233, and #234, 2026-12-27. PR #230 is the Phase 2–4 base, PR #233 adds memory, and PR #234 adds task/approval/session and Phase 7–8 surfaces. The chain is not merged. Browser/accessibility and Vercel acceptance remain pending by owner instruction.

## Original foundation findings

At the initial UI foundation audit, there was no HTTP server or API route layer. The primary entrypoints were the terminal wizard, `run`, and `code` commands. The Electron/Tauri directory is explicitly retired benchmark material under D-115/D-117 and is not a product template. The current implementation status below supersedes the original absence-of-API finding.

The existing profile YAML files (`src/profiles/profile-coding.yml` and `profile-minimal.yml`) describe Cordis service composition. They are configuration examples, not UI templates. The reusable application template is therefore the existing coding profile and its typed service APIs, not the desktop benchmark folders.

## Product direction

Build a local-first browser UI served by the Harness process. Do not add a remote hosted control plane in this phase. Bind only to loopback by default. The browser UI must never gain direct filesystem, shell, credential-store, or provider-token access.

Use Vite + TypeScript with no new UI framework dependency for the first shell. Keep the UI in `app/web`; keep HTTP transport and endpoint validation in `src/server`. The UI must call a typed same-origin API. It must not fabricate successful state when the API is unavailable.

## Existing public operations (not HTTP endpoints)

| Area | Existing operation | UI surface |
|---|---|---|
| Setup | `runWizard`, provider connection test, credential store, consent, doctor | Setup, provider, consent, diagnostics |
| Model | `runTask`, `runCodeTask`, model adapter and budgets | New task, run details, budget status |
| Agent | `AgentLoop.runTurn`, orchestrator plan/execute | Task timeline and subtask status |
| Tools | `ToolRegistry.list/call` | Tool catalog and governed tool activity |
| Approval | Policy gate approval request lifecycle | Approval inbox and decision details |
| Project files | Local file tools and retrieval tools | Project browser and search, strictly policy gated |
| Sessions | `SessionLog.create/list/read/readRange/resume/fork` | Session list, event timeline, resume/fork |
| Memory | Episodic/hot/semantic memory query and compaction | Memory explorer and scoped search |
| Workspace | Workspace lifecycle, capabilities, snapshots and transfer services | Workspace status, snapshots, transfer history |
| Sandbox | Provider status, doctor, argv-only run | Sandbox status and execution history, only when configured/authorized |
| Evaluation | EvalRunner and provenance-gated scoring | Evaluation runs and evidence |
| System | Egress status, budgets, credential status, doctor | System health and security settings |

These are in-process service methods and CLI capabilities, not network endpoints. The current coding profile does not register Vercel workspace services or enable `COMMAND_TOOL`. The web UI must not imply remote command execution is available.

## Current implementation status — 2026-12-25

Draft PR #230 adds a same-origin, loopback-only API server owned by `harness ui`. The process boots the coding profile once, serves the built `dist/web` assets, and stops the profile when the HTTP server shuts down. The browser has no direct filesystem, shell, or credential-store access and never reads stored provider credentials. A user-entered API key is held transiently in the password field/request memory and sent only to the loopback API for a one-off test; it is not persisted in browser storage or returned. The API does not expose command execution or arbitrary tool calls.

Implemented read routes:
- `GET /api/v1/health` and `GET /api/v1/capabilities` (transport built-ins).
- `GET /api/v1/providers` with a 32-provider cap.
- `GET /api/v1/tools` with a 100-tool cap and summary-only fields.
- `GET /api/v1/egress`.
- `GET /api/v1/budgets` with refreshed shared budget status.
- `GET /api/v1/doctor` with active credential backend, egress, provider inventory, budgets, and rate-limit diagnostics.
- `GET /api/v1/provider-setup` with saved/registered/active state and consent status.
- `GET /api/v1/tool-activity` with a 100-entry process-local metadata snapshot; it excludes tool inputs, outputs, session IDs, and approval payloads.
- `GET /api/v1/memory/episodes` with bounded cursor pages (maximum 40 API records; 25 per UI request), strict filters, bounded fields, and source session/event-sequence references.
- `GET /api/v1/memory/compaction` with current-process automatic-compaction counts/status and bounded error text only; it is not durable history.
- `POST /api/v1/session` exchanges the one-time 256-bit startup secret for the per-process mutation token after exact same-origin validation. Legacy `GET /api/v1/session` is rejected; the UI retains the token in same-origin `localStorage` shared across browser tabs. This is not a session-history API.

Implemented mutations:
- `POST /api/v1/providers/test` requires an explicit one-off remote-test acknowledgement and accepts only OpenAI/OpenRouter with fixed HTTPS hosts.
- `POST /api/v1/providers/save` requires a successful short-lived test ID plus separate provider-binding and project model-egress consent flags.
- `POST /api/v1/providers/revoke-binding-consent` and `POST /api/v1/providers/delete`.
- `POST /api/v1/egress/grant` and `POST /api/v1/egress/revoke`.

Provider credentials use the existing keychain-first/file-fallback credential store under a key namespaced by the active project identity. The default identity combines a safe directory label with a SHA-256 suffix of the resolved project-root string; an explicit project ID intentionally shares identity. Pending successful one-off test credentials remain in memory for at most five minutes, are capped at five entries, and are cleared on consent revocation or deletion. Failed test keys are not retained. Project egress is revoked before binding-consent writes/deletion; in-flight tests and saves are cancelled when consent changes. Project consent can be renewed only when binding consent remains and the saved host is already on the active allowlist. A new provider binding and its host allowlist become active after restarting the UI process.

The server enforces loopback binding, exact Host checks, one-time startup-secret bootstrap, same-origin mutation protection, a per-process token, no permissive CORS, bounded bodies/responses/assets, concurrency/rate limits, CSP, no-follow static reads, stable error envelopes, and response redaction. Read routes are exact-path handlers. Query parameters are accepted only for configured read routes and are bounded by a 2 KiB query ceiling, eight-parameter ceiling, duplicate-key rejection, 32-character key limit, and 1 KiB value limit. Built-in health/capability/session routes, mutation routes, and static assets reject query strings. Provider setup request DTOs reject unexpected fields. No duplicate AppCore, BudgetGate, CredentialStore, or EgressPolicy is created.

Phase 3 diagnostics and governed tool activity metadata are implemented. The activity snapshot is process-local and metadata-only; shared SQLite rate-window usage across processes is not reported. Sandbox-provider egress/consent is not exposed because the active coding profile has no registered sandbox provider and separate consent owner. Model egress is not reused for sandbox consent.

Session history is deliberately not exposed. File-backed `SessionLog.readRange()` scans from the beginning of the JSONL file to reach a later sequence, so limiting the returned page does not bound I/O. `SessionLog.list()` materializes the complete ID list. Both routes remain withheld until the storage layer provides genuinely bounded reads and enumeration.

The draft branch now includes provider setup HTTP integration tests for invalid credentials, unsupported-model and timeout outcomes, interrupted saves, revoked consent, and audit redaction. The append-only provider-setup audit log is implemented with fixed non-secret fields, cross-process locked no-follow appends, torn-tail refusal, and an 8 MiB ceiling. Full CI verification is pending. No browser, screen-reader, live-provider, or Vercel acceptance is claimed. No browser, screen-reader, live-provider, or Vercel acceptance is claimed. Keep `COMMAND_TOOL` disabled under D-117/D-118.

## API boundary and remaining implementation

The following subset is implemented on draft PR #230 and its Phase 5–6 follow-on branch. Keep remaining endpoints feature-gated and add them only when backed by an existing active-profile service and explicit policy/authorization wiring. The original proposed endpoint list follows as a future target:

- Remaining: bounded session list and event pages only after the storage layer provides bounded enumeration and I/O reads.
- Implemented partial local-owner episodic pages and current-process compaction status. Semantic search and sub-agent actor-scoped memory endpoints remain unavailable until the UI profile has configured semantic dependencies and an explicit actor-grant contract.
- Remaining: workspace status only after the provider is registered in the active profile and accepted.

Mutation endpoints, to be added only with matching policy and audit integration:

- Remaining: task, approval, session-fork, memory-search, and workspace mutations only after their service contracts, policy gates, and audit behavior are implemented.
- `POST /api/v1/tasks`
- `POST /api/v1/tasks/:taskId/cancel`
- `POST /api/v1/approvals/:approvalId/decision`
- `POST /api/v1/sessions/:sessionId/fork`
- `POST /api/v1/memory/search`
- `POST /api/v1/workspaces/:workspaceId/snapshots` and transfer operations only after provider-backed integration is accepted.

Do not implement an endpoint by reaching around a profile and constructing a weaker service stack. Do not expose arbitrary tool execution, arbitrary paths, shell strings, raw environment variables, credentials, or host subprocess execution.

## Security and acceptance requirements

1. Loopback-only bind by default; reject non-loopback bind unless a future explicit security decision defines authentication and transport.
2. Require an unpredictable per-process session token for protected requests. Bootstrap it only through a one-time 256-bit secret printed by the CLI and an exact same-origin POST. Keep the token out of URLs and logs; retain it in tab-scoped sessionStorage and enforce strict Origin/Host validation.
3. No permissive CORS. Reject cross-origin requests.
4. Validate every request and response with bounded schemas; enforce body, path, pagination, output and concurrency limits.
5. Redact secrets from all responses and logs.
6. Preserve D-110, D-117, D-118 and D-119. No host command execution, Docker/WSL/Crabbox, local fallback, or implicit Vercel enablement.
7. Task, approval, and workspace mutations must use the existing policy gates, budgets, capability checks, and append-only audit log. Provider setup is limited to fixed-host configuration and explicit consent; its append-only event log is separate from the consent-state store and never contains API keys or free-form provider errors.
8. Expose capability flags from actual booted services. UI routes must render unavailable states when a capability is not configured.
9. Add endpoint-level tests for validation, authorization, redaction, concurrency, cancellation and error mapping.
10. Verify via GitHub Actions. Do not run development commands on the host under AGENTS.md.

## UI route map

This is the planned navigation map, not a claim that every page is integrated. Overview, Setup, Tools (read-only catalog/activity), and a partial Memory page (episodic pages and process-local compaction status) have active API integration; task, approval, project, session, workspace, tool-execution, evaluation, semantic-memory search, and settings workflows remain unavailable or informational until their service contracts are implemented.

- `/` Overview: health, active project, capability availability, recent sessions.
- `/setup` Setup wizard and provider connection.
- `/tasks` Task creation and execution timeline.
- `/approvals` Approval inbox.
- `/projects` Project and bounded file/retrieval views.
- `/sessions` Session history, event details, resume/fork.
- `/memory` Episodic/hot/semantic memory.
- `/workspaces` Workspace lifecycle, snapshots and transfer (feature-gated).
- `/tools` Registered tool catalog and activity.
- `/evaluation` Evaluation and provenance.
- `/settings` Provider, consent, budgets and diagnostics.

## Delivery sequence

1. Establish UI shell, navigation, design tokens, responsive layout, and honest API-disconnected state.
2. Implement secure local HTTP server, capability discovery, health, doctor, provider/tool/session/budget/egress read endpoints.
3. Implement setup and task APIs using existing wizard/profile services and policy controls.
4. Implement approvals, session operations and memory views.
5. Implement workspace screens only after actual profile wiring and end-to-end acceptance.
6. Add endpoint contract tests, accessibility checks, browser smoke checks and docs generation.
7. Run final cloud sandbox acceptance last, after the other work is complete.

## Non-goals

- No desktop shell based on retired benchmarks.
- No hosted multi-user service or account system.
- No claim that the current backend has REST endpoints.
- No arbitrary shell/command endpoint.
- No fake/mock data presented as live Harness state.

## 2026-12-27 route integration update

The route map above is historical. The active coding profile now registers:

- Tasks: bounded list/detail/timeline reads; idempotent create; versioned cancel.
- Approvals: owner-scoped pending inbox; durable resolve; project-scoped terminal history.
- Sessions: indexed list/detail/event pages; resume/fork creates a new session copy with a 5,000-source-event cap.
- Projects: current project metadata plus bounded file listing and code search through fixed read-only retrieval tools.
- Workspaces: project-scoped lifecycle/lease/fence reads and snapshot metadata only.
- Evaluation: owner-label readiness checks only; scorer invocation is intentionally not exposed while D-109 provenance is incomplete.
- Settings: consolidated read-only status; provider/consent mutations remain in Setup.

The task/approval/session-index schemas extend the canonical project SQLite migration ledger through version 12. All project state stores use the same migration sequence. Session indexes contain event type, actor, timestamp, sequence, and allowlisted summary fields only. They do not persist raw prompts, tool inputs, tool outputs, or credential material.

Workspace transfer, restore, conflict-safe apply, and provider cleanup remain blocked until the provider capability and owner acceptance gates pass. Existing pre-index JSONL sessions are not backfilled automatically. Browser/accessibility and Vercel acceptance remain deferred until implementation and CI are complete.

## Current implementation note — 2026-12-27

The earlier architecture status above describes the initial phased UI state. The current implementation and exact acceptance boundaries are maintained in `docs/WEB-UI-ROADMAP.md`. PR #234 contains task/approval workflows, indexed sessions, memory filters, governed project retrieval, read-only workspace metadata, evaluation readiness and consolidated settings. The local browser has no arbitrary tool or shell endpoint. Workspace transfer/restore, evaluation scoring/run history, semantic memory search without embeddings, and browser/accessibility/Vercel acceptance remain unavailable or blocked as described in the roadmap.
