# Harness Web UI Architecture

Status: foundation proposal and implementation boundary, 2026-12-25.
Target branch: `feat/web-ui-foundation`.

## Findings

There is no existing HTTP server, REST router, GraphQL server, or browser application in the current main tree. The primary entrypoints are the terminal wizard, `run`, and `code` commands. The Electron/Tauri directory is explicitly retired benchmark material under D-115/D-117 and is not a product template.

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

## API boundary to implement

No HTTP endpoints currently exist. Add only endpoints backed by an existing service and explicit profile wiring. Initial read-only endpoints should be implemented first:

- `GET /api/v1/health`
- `GET /api/v1/capabilities`
- `GET /api/v1/doctor`
- `GET /api/v1/providers`
- `GET /api/v1/tools`
- `GET /api/v1/sessions`
- `GET /api/v1/sessions/:sessionId/events?from=&to=`
- `GET /api/v1/budgets`
- `GET /api/v1/egress`
- `GET /api/v1/memory/episodes` (bounded and actor-scoped)
- `GET /api/v1/workspaces` only after a workspace provider is actually wired.

Mutation endpoints, to be added only with matching policy and audit integration:

- `POST /api/v1/setup/provider-test`
- `POST /api/v1/setup/credentials` (secret input only; never return secret material)
- `POST /api/v1/setup/consent`
- `POST /api/v1/tasks`
- `POST /api/v1/tasks/:taskId/cancel`
- `POST /api/v1/approvals/:approvalId/decision`
- `POST /api/v1/sessions/:sessionId/fork`
- `POST /api/v1/memory/search`
- `POST /api/v1/workspaces/:workspaceId/snapshots` and transfer operations only after provider-backed integration is accepted.

Do not implement an endpoint by reaching around a profile and constructing a weaker service stack. Do not expose arbitrary tool execution, arbitrary paths, shell strings, raw environment variables, credentials, or host subprocess execution.

## Security and acceptance requirements

1. Loopback-only bind by default; reject non-loopback bind unless a future explicit security decision defines authentication and transport.
2. Require an unpredictable per-process session token for mutating requests. Keep it out of URLs and logs; use a same-origin secure mechanism and strict Origin/Host validation.
3. No permissive CORS. Reject cross-origin requests.
4. Validate every request and response with bounded schemas; enforce body, path, pagination, output and concurrency limits.
5. Redact secrets from all responses and logs.
6. Preserve D-110, D-117, D-118 and D-119. No host command execution, Docker/WSL/Crabbox, local fallback, or implicit Vercel enablement.
7. Mutations must use the existing policy gates, consent checks, budgets, capability checks and append-only audit log.
8. Expose capability flags from actual booted services. UI routes must render unavailable states when a capability is not configured.
9. Add endpoint-level tests for validation, authorization, redaction, concurrency, cancellation and error mapping.
10. Verify via GitHub Actions. Do not run development commands on the host under AGENTS.md.

## UI route map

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
