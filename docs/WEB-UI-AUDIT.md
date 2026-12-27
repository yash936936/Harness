# Web UI Product Audit

Date: 2026-12-25
Branch: `feat/web-ui-foundation`
Scope: inspect the current browser UI and the backend services it proposes to expose. This is a source audit, not a live browser acceptance test.

## Executive finding

The browser UI is a visual shell only. It has 11 navigation destinations, one attempted health request, no HTTP server, no API route handlers, no API client, no persistent UI state, and no workflow forms. Ten destinations render the same generic integration-pending screen. A green health response would not prove the provider, task, approval, session, memory, workspace, tool, or evaluation services are available.

Do not describe this branch as a usable end-user application. It is a UI foundation plus a proposed API architecture.

## 1. Implicit state machines found in the backend

These states and transitions exist in service logic or event records. They are not yet exposed as a coherent UI state model.

| Domain | Observed states / transitions | Source and UI gap |
|---|---|---|
| Provider setup | configured -> connection test pending -> success/failure; remote test requires one-off acknowledgement; ongoing project egress consent is separate | AppCore provider connection and EgressPolicy. No setup UI, saved provider form, consent screen, or status API. |
| Task / agent run | start -> plan -> execute subtasks -> retry/continue/abort -> finish; tool/model failures and max-step termination are logged | CLI code flow, AgentLoop, Orchestrator. No task entity/API, task list, progress view, cancellation endpoint, or restart/recovery UX. |
| Tool call | requested -> input normalized/validated -> allowed/denied/held -> executed -> result logged; infrastructure logging failure fails closed | ToolRegistry and PolicyGates. No tool activity timeline or user-facing error mapping. |
| Approval | pending -> approved/denied/timeout; deny-listed actions cannot be overridden; external side effects always require approval | PolicyGates pending map and append-only events. Current coding CLI supplies a terminal approver. No UI approval queue or durable UI decision handler. |
| Session | create -> append ordered events -> read/resume/fork; fork copies a bounded event prefix and records origin | SessionLog. No session browser, event paging, resume/fork actions, or per-user ownership layer in the UI. |
| Egress consent | no consent -> explicit remote acknowledgement for one-off probe -> persisted project consent for runtime calls; host allowlist checked separately | EgressPolicy and provider connection test. No consent-management UI. |
| Budget | available -> reserved (in-flight) -> settled/released; hard limit rejects spend; daily usage persists and rolls over on UTC day | Budgets and SQLite reservation/rate-limit/lease contracts. No budget dashboard or limit-exceeded explanation. |
| Memory | episode recorded -> indexed/queryable -> candidate compaction -> promoted/rejected; automatic compaction can succeed or fail without failing the user turn | Memory, episodic, semantic and compaction services. No actor-scoped explorer, provenance view, or compaction status screen. |
| Workspace | creating -> ready -> transferring/running -> ready -> closing -> closed; failed/unknown recovery paths; lease/fence checks guard transitions | Workspace store/runtime and snapshot/transfer services. Workspace provider is not wired into the default coding profile and transfer acceptance remains incomplete. |
| Evaluation | session events -> scorer outcomes -> weighted score -> pass/fail with failure list | EvalRunner. No evaluation run list, input selection, scorer details, or provenance UI. |

## 2. Half-built or disconnected product surfaces

### Browser UI

- Overview cards for tasks, approvals, and sessions are hard-coded em-dash placeholders.
- The service cards display "Available" solely when the health endpoint responds. This incorrectly equates process health with feature availability.
- The API paths printed on the page are proposed paths, not implemented endpoints.
- Every non-overview route uses one generic unavailable renderer. No route-specific UI exists.
- "Create a task", notification, and Help controls do not perform their advertised actions. The workspace selector, profile/user row, and overflow controls are decorative.
- There is no API client, loading/error/empty state model per feature, retry action, form validation, optimistic update, or UI persistence.
- Route matching only recognizes exact known paths; unknown paths silently become Overview. Direct-link and refresh behavior has not been browser-tested.
- Health failures are swallowed into a single "API not connected" status. HTTP status, malformed response, timeout, and connection errors are not explained.

### Backend integration gaps

- No HTTP server, route handlers, authentication/session model, request schemas, API contract tests, or UI-to-service wiring exist.
- AppCore is not wired into the built-in profiles; its own source comments say it is standalone. The wizard is still the active setup client.
- The coding CLI uses a terminal approval callback. That is not an approval service suitable for a browser.
- Workspace services exist in source, but the default profile does not register the Vercel workspace runtime. Workspace transfer and live provider acceptance remain incomplete.
- Evaluation can score an existing session but is not a persistent evaluation job system.
- The UI architecture document lists desired endpoints. They must not be mistaken for implemented endpoints.

## 3. Required user journey, start to finish

This is the minimum intended single-user journey. Most steps are backend/CLI capabilities today, not browser functionality.

1. Start Harness from an explicitly selected project directory and select the supported coding profile.
2. Configure a supported model provider and model. Store credentials through the existing credential store; never expose secret values in the UI.
3. Run a provider connection test. For remote providers, show destination and data disclosure, obtain explicit one-off acknowledgement, then show latency/result.
4. Review and grant separate project-level model egress consent for the exact allowlisted host. Explain that sandbox egress is a separate consent.
5. Run doctor and show actual profile capabilities, provider status, credential-store type, egress, and budget status.
6. Create a task with a bounded prompt and project scope. Show the exact provider/destination and budget constraints before execution.
7. Run planning and execution. Show task/session IDs, ordered events, subtask progress, tool calls, retries, and terminal outcome.
8. When policy holds an operation, show the immutable operation snapshot, reason, risk class, timeout, and explicit approve/deny controls. Record the actor and decision. Never silently approve.
9. On completion or failure, show the final result, session event timeline, provider errors, budget usage, and safe recovery/retry guidance.
10. Browse or fork the session. Search memory only within the caller's actor grant and show provenance.
11. Run evaluation only when the session and required owner-authored labels/provenance meet the accepted evaluation rules.
12. If workspace support is enabled in a future accepted profile, show lifecycle, lease expiry, snapshots, transfer validation, conflicts, and cleanup. Do not expose this journey while provider integration is unavailable.

## 4. Not-yet list

Move these out of the "available now" product promise until implemented and tested:

- [ ] Local HTTP server and lifecycle management.
- [ ] Strict loopback binding, Host/Origin checks, same-origin protection, mutation token/session protection, no permissive CORS.
- [ ] API schemas, bounded payloads/pagination/concurrency, redaction, stable error codes.
- [ ] Real capability discovery from the active profile.
- [ ] Provider setup, credential save/delete, connection probe, separate consent UX.
- [ ] Task create/list/detail/cancel and execution event stream.
- [ ] Durable approval inbox and browser decision workflow wired to policy gates.
- [ ] Session list/detail/event paging/resume/fork.
- [ ] Actor-scoped memory query, provenance, compaction status.
- [ ] Project file/search UI with existing path, symlink, secret, and policy restrictions.
- [ ] Tool catalog and governed tool activity view; no arbitrary tool-call endpoint.
- [ ] Budget, rate-limit, egress and doctor dashboards.
- [ ] Evaluation history, scorer outcomes, label provenance and report detail.
- [ ] Workspace UI only after provider/profile wiring and end-to-end transfer acceptance.
- [ ] Route-specific loading, empty, offline, forbidden, validation, conflict, timeout, cancellation and server-error states.
- [ ] Browser accessibility, keyboard, responsive, direct-link, refresh, and cross-browser acceptance.
- [ ] Real-data, large-data, restart, and concurrent-user acceptance.

## 5. What can break with real data and two users

These are risks to test, not claims that every case is already failing.

1. **No user identity or authorization boundary:** the UI hard-codes "Developer" and the backend API does not exist. Two browser users cannot be authenticated, separated, or assigned roles. Do not expose the server to a LAN or treat loopback as multi-user security.
2. **Shared project/state scope:** current CLI state commonly lives under one project's `.harness` directory. Without explicit user/project scoping, two users may see or mutate the same sessions, consent, credentials, budgets, and workspace records.
3. **Approval ownership:** the current coding flow asks a terminal callback. A second user cannot reliably see who owns a pending decision, whether the request expired, or whether a stale decision is being submitted. Approval snapshots and terminal outcomes need durable ownership and compare-and-set semantics at the API boundary.
4. **Concurrent task limits:** budget reservations, SQLite coordination and fenced workspace leases provide backend building blocks. The UI has no task scheduler, admission control, cancellation coordination, or per-user quotas.
5. **Large session and memory data:** rendering full histories or memory results without bounded pagination, virtualized lists, and cursor handling will consume excessive memory and can freeze the browser.
6. **Stale state and duplicate submissions:** retries, double-clicks, browser refreshes, network retries and two tabs can submit duplicate tasks or stale approval decisions unless idempotency keys and version checks are defined.
7. **Process restarts:** UI state is entirely in memory. The backend persists some sessions, budgets, memory, and workspace records, but there is no server reattachment or UI recovery contract for active tasks and pending approvals.
8. **Cross-user memory disclosure:** memory already has actor-grant checks in service logic. The future API must derive actor identity from authenticated server state, never trust a caller-supplied actor field.
9. **Secret leakage:** provider keys, environment variables, prompts, tool inputs, and file contents must never be included in diagnostics, browser logs, generic errors, or API responses.
10. **Workspace contention:** leases and fencing reject stale owners, but the UI still needs to show lease expiry, unknown state, conflict, cleanup and recovery rather than presenting a stale workspace as ready.

Minimum two-user test: two independent browser profiles, two identities, same project, simultaneous task creation, simultaneous approval decisions, session visibility checks, memory visibility checks, budget contention, refresh/reconnect, and server restart. Expected result: no cross-user reads or writes, no duplicate execution, stale decisions rejected, and audit attribution preserved.

## 6. Error-screen requirements

Current implementation: the health request catches every error and displays only "API not connected". Every other screen displays the same "This surface is not connected yet" message. There are no workflow-specific error screens.

Required user-facing states:

| State | Must show | User action |
|---|---|---|
| Starting/loading | What is loading, elapsed time, cancel where safe | Wait or cancel |
| API offline | Harness process unavailable; last successful check; retry | Restart runtime or retry |
| Feature unavailable | Capability absent from active profile and why | Configure/enable only through supported setup |
| Unauthorized/forbidden | Access denied without leaking resource existence or secrets | Switch identity/request access |
| Validation error | Field-level message and safe correction | Edit and resubmit |
| Provider connection failure | Provider, sanitized error category, timeout/latency, no key | Check host/model/credential |
| Consent required | Exact destination, data categories, one-off vs persistent consent | Review and explicitly consent or cancel |
| Budget/rate limit | Metric, scope, used/limit, reset time where known | Wait or ask owner to change limit |
| Approval pending/expired | Operation snapshot, reason, expiry, decision status | Approve/deny while current |
| Conflict/stale state | Resource version/state and why action was rejected | Refresh and reconcile |
| Task failed/cancelled | Last completed step, safe error, session link, whether retry is safe | Inspect/retry only if safe |
| Empty state | No records and current filters/scope | Create first item or change filter |
| Server error | Correlation ID, safe summary, retryability | Retry or report diagnostics |
| Partial success | Completed and failed sub-operations separately | Review and resume only remaining safe work |

Never display raw stack traces, credentials, unrestricted paths, raw environment values, or unredacted tool payloads.

## 7. Manual acceptance checklist

### Current shell
- [ ] UI title, header, sidebar and footer consistently say Harness.
- [ ] Every nav item works with mouse and keyboard.
- [ ] Browser back/forward, direct URL, refresh and unknown URL behavior are correct.
- [ ] Mobile and desktop layouts have no clipping or horizontal overflow.
- [ ] Decorative controls are removed or perform their stated action.
- [ ] Overview never labels a service available based only on health.
- [ ] Health failure distinguishes offline, timeout, invalid response and server error.

### Runtime and setup
- [ ] Start/stop/restart Harness and observe UI connection recovery.
- [ ] Configure each supported provider without rendering or logging secrets.
- [ ] Test invalid key, unreachable host, timeout, unsupported model and provider recovery.
- [ ] Verify remote probe acknowledgement and ongoing project consent are separate.
- [ ] Verify doctor reports only capabilities actually registered in the active profile.

### Tasks, tools and approvals
- [ ] Create a task and see a durable task/session ID.
- [ ] Observe plan, subtask, tool, retry and terminal events in order.
- [ ] Cancel a running task and verify no later mutation slips through.
- [ ] Trigger read-only, real-fs-write, external-side-effect, deny-listed and timeout policy paths.
- [ ] Approve and deny an exact immutable request; test stale, duplicate and expired decisions.
- [ ] Confirm every decision and result appears in the audit/session timeline.

### Sessions, memory and evaluation
- [ ] List, page, inspect, resume and fork sessions.
- [ ] Load a large session without freezing or unbounded memory growth.
- [ ] Search memory with actor scoping and verify another actor cannot read it.
- [ ] Inspect compaction success, rejection and failure.
- [ ] Evaluate a valid session and verify missing labels/provenance fail closed.

### Data, concurrency and recovery
- [ ] Test empty, typical, maximum-size and malformed inputs.
- [ ] Test duplicate clicks, retries, two tabs and browser refresh during mutations.
- [ ] Test process restart during task execution and pending approval.
- [ ] Test two independent users against the same project and verify strict isolation.
- [ ] Test concurrent budget reservations and lease/fencing conflicts.
- [ ] Verify errors and logs redact credentials, environment variables, prompts and private file content.
- [ ] Verify all list endpoints are paginated and bounded.

### Release gates
- [ ] API contract and security tests pass in CI.
- [ ] UI build and TypeScript checks pass in CI.
- [ ] Browser smoke and accessibility checks pass.
- [ ] Two-user acceptance evidence is recorded.
- [ ] Live Vercel/workspace acceptance is run last, only after provider integration is complete and explicitly authorized.

## Evidence boundary

Inspected the UI source, its PR diff, CLI entrypoints, coding profile, AppCore, provider connection checks, doctor, budgets, tool registry, policy gates, session log, memory, evaluation and workspace state/manifest code. The GitHub Actions run for the latest PR head was queued at audit time. No browser session, live model provider, live Vercel workspace, or two-user runtime test was performed. Source presence and unit tests are not live acceptance.

---

## 2026-12-25 Phase 2–4 implementation follow-up

Draft PR #230 now adds a loopback-only same-origin API server, the `harness ui` lifecycle, a typed browser API client, health/capability/provider/tool/egress/budget/doctor/provider-setup routes, and consent-gated OpenAI/OpenRouter setup. The browser receives provider summaries and status, never stored credential values. A user-entered API key is held transiently for the one-off test request, is not stored in browser storage, and is saved server-side only after the successful test and separate consents. Provider-binding consent and project model-egress consent remain separate. Project consent can be renewed only when binding consent and the saved host allowlist are valid. The provider requires a process restart before it is loaded and its host allowlist is active.

The initial audit's statement that no HTTP server or API handlers exist is historical and superseded by this follow-up. The implementation still does not provide task creation/execution, approval handling, session history, memory browsing, workspace operations, arbitrary tool execution, or sandbox command execution. `COMMAND_TOOL` remains disabled.

The current consent store records state and decision timestamps. A separate append-only provider-setup event log now records test/save/grant/revoke/delete starts and outcomes without credentials or free-form errors. It uses a project-local JSONL file, cross-process locking, no-follow append, torn-tail refusal, and an 8 MiB hard ceiling. A bounded-work review withheld session list/event routes: file-backed `SessionLog.readRange()` scans the full JSONL file to reach a later sequence, and `SessionLog.list()` materializes the full ID list. A page-size cap alone would not bound I/O. Session browsing requires indexed/offset reads and bounded enumeration before exposure.

Phase 3 is partial: doctor diagnostics and local rate-limit/concurrency state are available; shared-store rate-window usage is not exposed. Sandbox-provider egress/consent remains blocked until a sandbox provider and separate consent owner are registered in the active profile. Model egress is not reused for sandbox consent.

The first PR #230 CI run failed typecheck and generated-doc drift; those findings were corrected. Provider setup route integration and audit persistence tests have since been added. A fresh full CI run is required. Browser route/keyboard/focus/reduced-motion/responsive checks, screen-reader verification, live provider tests, and Vercel acceptance remain pending. This is not a live end-to-end acceptance result.

## 2026-12-27 implementation follow-up

The earlier audit is historical. The follow-on branch feat/ui-phase5-task-approval-api now adds the following local API/UI surfaces:

- Durable task records, idempotency, lifecycle transitions, race-safe cancellation, interrupted-task recovery, and a bounded execution timeline.
- Durable policy approval snapshots, expiry, version-checked decisions, owner-scoped pending approvals with TTL expiry, a pending inbox, and terminal decision history.
- Indexed session catalog and event pages, safe metadata summaries, and continuation/fork into a new session. Fork materialization is capped at 4,999 source events plus one fork-origin event (5,000 total).
- Current-project metadata, bounded file listing, and code search through the fixed read-only retrieval tools.
- Read-only workspace lifecycle, lease/fence, and snapshot-manifest metadata. No provider transfer/restore/apply operation is exposed.
- Evaluation readiness checks for owner labels and genuine session references. Scoring remains disabled until the D-109 human-label/provenance workflow is completed and verified.
- Consolidated settings for provider binding, model egress consent, budgets, credentials, rate limits, and diagnostics. Mutations remain in Setup.

Task, approval, timeline, and session-index tables are migrations 9–12 in the canonical per-project SQLite migration ledger shared with budget, rate-limit, workspace, and snapshot stores. Session event indexes store allowlisted metadata only, never raw prompts, tool inputs, tool outputs, or credentials.

**Remaining implementation/acceptance boundaries:** existing JSONL sessions are not automatically backfilled into the new session catalog; semantic memory search is unavailable without embeddings; workspace transfer/restore/conflict-safe apply remain blocked on provider acceptance; evaluation scoring remains blocked by D-109/D-117; browser, keyboard, screen-reader, responsive, and Vercel acceptance have not been run. COMMAND_TOOL remains disabled.



## 2026-12-28 source security and UI follow-up audit

The original 2026-12-25 findings above are historical and superseded by the implementation updates below. Source review of `src/server/local-api.ts`, `src/server/start-ui.ts`, task/approval/project/provider routes, `app/web/main.ts`, `app/web/style.css`, `app/web/index.html`, and focused tests found:

- Loopback binding, exact Host validation, fetch-site checks, same-origin mutation checks, process-local mutation token, no CORS, bounded concurrency/rate/body/query/static-asset/response handling, stable errors, route validation, and response sanitization/redaction are implemented.
- Security headers include CSP, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Cache-Control no-store, and Cross-Origin-Resource-Policy. The local server uses HTTP on loopback by design; it is not a public HTTPS service.
- Read APIs are loopback-scoped and may omit Origin; they do not have account authentication. The product is explicitly single-user local. The per-process token protects mutations, not tenant identity. Do not claim full user authentication, multi-tenant RLS, or hosted security.
- Task and approval stores use parameterized SQLite operations with server-bound project/owner scope. Frontend-supplied project/owner identity is not the authority. Project retrieval uses fixed registered read-only tools and validates path/query bounds.
- Browser-side provider credentials are transient request inputs only; they are not written to localStorage/sessionStorage or returned by the API. Provider egress is HTTPS-host-allowlisted and consent-gated. Sandbox egress is a separate blocked capability.
- No public user-upload, registration, password, payment, webhook, waitlist, or contact-form endpoints exist. MIME/upload validation, JWT secret rotation, password hashing/reset, MFA, CAPTCHA, payment integrity, webhook signatures, private cloud buckets, and public form spam controls are not applicable to this local control-room scope. Reassess before adding any such feature.
- The UI uses a single sans family in its active stylesheet, removes decorative nav icons, has a focused live-runtime overview, route-specific titles, a description meta tag, favicon, custom not-found rendering, a collapsible mobile menu, keyboard focus styling, reduced-motion fallback, and workflow loading/error/empty/success states. Source tests assert these contracts.
- No third-party analytics, cookies, tracking consent, fake reviews, marketing FAQs, waitlist, contact page, or payment thank-you page were added. These would add unrelated data collection or fake product surfaces to a local-first control room.

Automated evidence: post-merge CI run #2477 passed on main commit `5ccf7233f598c893c085596db17b26990350d46f`. This is not browser acceptance. Broken links, mobile viewport overflow, direct refresh/back/forward, keyboard-only operation, focus restoration, screen-reader announcements, reduced-motion behavior, and real task/approval/session interactions remain to be checked in a browser. Vercel acceptance remains last.
