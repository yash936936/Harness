# Harness UI implementation roadmap

Date: 2026-12-28
Branch: `main` at `b97c35c94ac6d95af213e94f5557613230ac0ae8`
Status: Phases 0–4 are implemented; earlier CI evidence applies only to their recorded commits. Phase 5 task lifecycle, durable approvals, task UI, and approval history are implemented. Phase 6 indexed session discovery, bounded event paging, catch-up, continuation/fork, and the filtered memory explorer are implemented. Phase 7 governed project retrieval and read-only workspace metadata are implemented. Phase 8 evaluation readiness and read-only settings are implemented. Semantic memory search, workspace transfer/restore, and evaluation scoring/run history remain unavailable for documented backend/provenance reasons. Post-merge main CI run #2494 passed on commit `b97c35c94ac6d95af213e94f5557613230ac0ae8`, including Ubuntu/Windows Node 20.19.0 and 22.12.0, architecture baseline, docs drift, dependency/security, license inventory, and ci-pass. PRs #230, #233, #234, #235, #236, #225, and #226 are merged. Browser/accessibility acceptance remains pending; live Vercel acceptance is last.

## Execution loop ledger — 2026-12-26

| Loop ID | Goal and acceptance criteria | Dependencies | Risk | Status | Evidence and exact blocker |
|---|---|---|---|---|---|
| UI-P2-API | Secure loopback transport, typed API client, active-profile route ownership, strict DTOs, redaction, body/response bounds, stable errors, shutdown tests. | Phase 1 shell; coding-profile lifecycle. | P1 | passed | PR #230 implements the transport and typed contracts. Route-wide redaction and response-limit tests cover all six custom read routes. CI #51986872293 passed the full platform matrix and required checks. Browser acceptance remains a separate pending loop. |
| UI-P3-DIAG | Expose truthful health/capabilities, bounded provider/tool inventory, doctor, budget, model egress, and local limiter state. | UI-P2-API; active profile services. | P2 | passed | Active-profile health/capabilities, provider/tool inventory, doctor, budgets, model egress, and local limiter snapshot are implemented and covered by CI #51986872293. Shared SQLite rate-window usage is intentionally not reported. |
| UI-P3-ACTIVITY | Expose a bounded process-local view of completed tool-call metadata without inputs, outputs, session IDs, or approval payloads. | ToolRegistry; active-profile read route; typed browser client. | P2 | passed | Added a 100-record in-memory ring, exact read-only route, strict DTO parser, Tools-page activity feed, and payload-exclusion/bounds tests. CI #51990619026 passed the full matrix. |
| UI-P3-SESSIONS | Add bounded session discovery and event paging without exposing payloads or scanning unbounded history. | Session-log storage/index changes. | P2 | passed | SQLite session catalog and event metadata index; page limits 1–50; safe summaries; bounded resume/fork materialization capped at 4,999 source events plus one fork-origin event (5,000 total). Existing pre-index sessions are not automatically backfilled. Current main CI #2494 passed. |
| UI-P3-SANDBOX | Expose sandbox provider status and separate project sandbox-egress consent/host allowlist. | Active-profile sandbox provider and separate consent owner. | P1 | Blocked | The coding profile has no registered sandbox provider/consent owner for this UI path. D-117/D-118 require separate model and sandbox destinations. Do not reuse model egress. |
| UI-P4-PROVIDER | Add supported remote provider setup, one-off test, project-scoped credentials, separate binding/model consent, safe revoke/delete/regrant, and failure recovery. | UI-P2-API; existing credential store, provider adapter, EgressPolicy. | P1 | passed | OpenAI/OpenRouter setup, project key namespace, TTL, fail-closed rollback/revocation, consent renewal, provider audit, and unit/HTTP recovery tests are implemented. CI #51986872293 passed the full matrix. Sandbox consent remains a separate blocked dependency. |
| UI-VERIFY | Verify types, lint, focused/full tests, docs drift, security, and supported OS/Node matrix. | All implementation loops. | P1 | passed | Post-merge main CI run #2494 passed all 10 jobs on commit `b97c35c94ac6d95af213e94f5557613230ac0ae8`, including Ubuntu/Windows Node 20.19.0 and 22.12.0, architecture baseline, docs drift, dependency/security, license inventory, and ci-pass. The acceptance-gates-not-run job is informational only. |
| UI-API-TOKEN | Require process-token access on every API route except the same-origin bootstrap; keep token in memory and retain exact same-origin mutation checks. | UI-P2-API | P1 | passed | PR #235 merged; regression tests cover unauthenticated read denial and client token attachment. Full post-merge CI #2494 passed. Process token is not account identity. |
| UI-POLL-RENDER | Avoid full DOM replacement for unchanged polling snapshots and ignore background-route refresh results. | UI task, approval, session, workspace polling views. | P2 | passed | PR #236 merged; source-contract regression tests cover all four polling views. Full post-merge CI #2494 passed. |
| UI-BROWSER | Verify routes, refresh, keyboard/focus, reduced motion, responsive layout, screen reader, and visual behavior in a real browser. | UI-P2-API and a verified preview/browser environment. | P2 | Pending | Explicitly kept pending by owner instruction. No browser or assistive-technology verification was attempted. Deployment readiness, if available, is not browser acceptance. |

## Product boundary

Build a local-first browser control room served by the Harness process. The browser is a client of a typed same-origin API. It must not access the filesystem, shell, credential store, model tokens, or sandbox directly.

This is a single-local-user product surface in the current scope. Do not imply hosted multi-user support or expose the local server to a LAN. Existing policy gates, hard denials, approval snapshots, budgets, project egress consent, audit events, and profile capability checks remain authoritative.

Binding constraints: AGENTS.md, D-110, D-117, D-118, D-119. Do not run host development commands. Use GitHub Actions for repository validation. Keep `COMMAND_TOOL` disabled until the separately approved workspace transfer, result synchronization, lifecycle, and policy gates are complete. Model-provider egress and sandbox-provider egress are separate consent destinations.

## Delivery phases

### Phase 0. Repository baseline and CI recovery
- [x] Read AGENTS.md, context.md, current state/status, failure ledger, and accepted architecture decisions.
- [x] Refresh PR #227 head and inspect the existing UI, architecture note, and audit.
- [x] Record the UI product audit in docs/WEB-UI-AUDIT.md.
- [x] Identify the current CI failures from run #1762.
- [x] Correct the Vite CLI root argument in dev/build/preview scripts.
- [x] Upgrade Vite to patched `8.4.6` and regenerate the lockfile.
- [x] Obtain a fresh full CI pass, including npm audit and all supported OS/Node matrix jobs. PR #228 head CI #1777 and post-merge main CI #1778 passed.

Exit gate: the current branch has a clean required CI result. No feature work is called complete while the build or dependency audit is red.

### Phase 1. Honest, accessible UI foundation
- [x] Preserve the existing navigation shell and responsive layout.
- [x] Report health endpoint reachability separately from feature availability.
- [x] Distinguish HTTP failure, malformed health response, timeout, and unreachable API.
- [x] Render unknown paths as not-found rather than silently routing to Overview.
- [x] Remove decorative notification/help/workspace/profile/overflow affordances that had no action.
- [x] Remove the fake task-creation call-to-action and placeholder approval count.
- [x] Add route resolver/history-adapter tests for all 11 known paths, unknown paths, navigation, popstate synchronization, and direct-load path resolution.
- [x] Add a skip link, main landmark, page heading, live health status, visible keyboard-focus styling, reduced-motion styling, and mobile horizontal-navigation overflow handling. Source-contract tests cover these requirements.
- [ ] Complete real-browser keyboard, screen-reader, focus, reduced-motion, and responsive-overflow verification. Automated source checks do not replace browser or assistive-technology testing.
- [~] Add a typed same-origin API client with timeout/network/HTTP/invalid-response errors and in-memory mutation-token handling (implementation present; CI pending).

Exit gate: every visible control has a real action; route and health states are tested; browser accessibility acceptance is recorded; no UI label overstates backend capability.

### Phase 2. Secure local HTTP server and API contracts
- [x] Inspect current CLI, profile, AppCore, egress, doctor, and component integration points.
- [~] Add a loopback-only transport foundation with exact Host validation and no configurable network interface (CI pending).
- [~] Enforce same-origin for mutations, reject cross-site fetch metadata, and emit no CORS headers (CI pending).
- [~] Protect mutations with a random per-process token delivered only through an exact same-origin session endpoint (CI pending).
- [~] Add body/response limits, concurrency/rate limits, stable error envelopes, and per-route mutation validators (CI pending).
- [~] Add transport regression tests for host/origin/token/body/method/rate/sanitization/shutdown behavior (CI pending).
- [~] Wire server startup/shutdown into `harness ui` and serve the built UI assets on the same origin (CI pending).
- [~] Bind health, capabilities, bounded provider inventory, read-only tool catalog, model-egress status, and LLM budget status to the active coding profile (CI pending).
- [~] Add active-profile-backed doctor diagnostics and provider setup state/mutations; no duplicate AppCore, BudgetGate, CredentialStore, or EgressPolicy instances are constructed (CI pending).
- [x] Typed client DTO validation covers each exposed response. Shared server serialization/redaction and response-size tests cover all seven custom read routes. Session discovery remains unexposed because the current store list operation materializes all session IDs.
- [~] Add the shared typed frontend API client/error contract and connect the health/capability routes (CI pending).
- [x] Verify full contract tests and CI. PR #230 CI run #51986872293 passed all required jobs on the four OS/Node combinations.

Initial read-only routes, only when backed by a registered service: health, capabilities, doctor, providers, tools, budgets, and egress. Session routes remain withheld until the store provides bounded enumeration and reads. Do not invent endpoints or create weaker service instances outside the active profile.

Exit gate: security tests pass and each endpoint has a documented service owner, schema, bounds, and capability rule.

### Phase 3. Runtime visibility
- [x] Health and server lifecycle status.
- [x] Active-profile capability matrix.
- [x] Doctor diagnostics with redaction, backed by the active BudgetGate, existing credential store, active egress policy, provider inventory, and model rate limiter.
- [x] Configured provider binding inventory without credential disclosure (not a connection test or health claim).
- [x] Provider setup state and one-off connection test without credential disclosure. It reports configured/active state, not ongoing live health.
- [x] Registered tool catalog, read-only; no arbitrary tool execution endpoint.
- [x] Governed tool activity metadata uses a 100-record process-local ring and read-only route. The DTO contains only timestamp, tool name, action class, outcome, and error kind; it excludes inputs, outputs, actor IDs, session IDs, and approval payloads.
- [x] LLM budget usage and configured limits from the active BudgetGate.
- [x] Local rate-window usage, local in-flight/pending counts, and configured concurrency limits. Shared SQLite window usage across processes is not exposed.
- [x] Model-provider project egress consent and allowlist status.
- [ ] Sandbox-provider egress status with a separate consent destination. Blocked until a sandbox provider and its consent owner are registered in the active profile; do not reuse model egress.
- [ ] Bounded metadata-only event paging. The current file-backed `readRange()` scans from the beginning of the session file, so a 100-event return limit does not bound I/O. Do not expose it until the storage layer adds indexed/offset reads or a strict byte ceiling.
- [ ] Bounded session discovery/listing; the current `SessionLog.list()` materializes the full ID list and is not exposed.

Exit gate: all displayed data comes from live, authorized API responses; empty, unavailable, forbidden, and error states are distinct.

### Phase 4. Provider setup and consent
- [x] Provider/model selection limited to supported OpenAI-compatible adapters: OpenAI and OpenRouter, with fixed HTTPS hosts.
- [x] Credential input and storage through the existing keychain-first/file-fallback credential-store implementation; secret material is never returned to API responses.
- [x] One-off connection test with explicit destination/data disclosure and a separate remote-test acknowledgement.
- [x] Separate provider-binding consent and project model-egress consent; the saved provider host is the only model-egress host enabled on process restart.
- [x] Namespace provider credentials and binding consent by project identity to prevent keychain cross-project collisions.
- [x] Expire pending one-off test credentials automatically and clear pending tests on project/binding consent revocation or provider deletion.
- [x] Revoke project egress before binding-consent persistence/deletion so credential-store failures do not leave remote egress enabled.
- [x] Allow explicit project-consent renewal only when binding consent remains and the saved provider host is on the active allowlist.
- [ ] Separate sandbox-provider egress consent and host allowlist. Blocked on active-profile sandbox provider/consent ownership.
- [x] Add an append-only project-local provider-setup audit trail for started/succeeded/failed test/save/grant/revoke/delete outcomes. It accepts only fixed event fields, excludes keys and free-form errors, serializes appends under a cross-process lock, rejects symlinks/hard links/permissive Unix modes, and stops at 8 MiB without deleting history.
- [x] Add integrated HTTP route tests for invalid credentials, unsupported-model responses, timeout responses, interrupted saves, revoked consent, and audit redaction. Full CI passed.

Exit gate: secrets never appear in DOM, logs, errors, URLs, or persisted UI state; policy and consent services remain authoritative.

### Phase 5. Tasks, execution timeline, and approvals
- [x] Bounded task creation with explicit project scope and provider/budget guardrails.
- [x] Durable task/session IDs, idempotent submission, and bounded task listing/detail.
- [x] Ordered task timeline with safe event summaries and retention metadata.
- [x] Cancellation with versioned, race-safe terminal state and interrupted-task recovery.
- [x] Durable approval inbox backed by immutable policy-gate snapshots.
- [x] Approve/deny with expiry, stale-version rejection, owner scope, and audit history.
- [x] Task and approval screens with loading, error, empty, detail, and history states.

Implementation is source-complete on PR #234; current-head CI is pending. Safe automatic retry of external side effects is intentionally not offered.

Exit gate: no policy bypass; duplicate submissions are safe; approvals are durable, auditable, expiring, and compare-and-set.

### Phase 6. Sessions and memory
- [x] Bounded indexed session listing and event range paging with persisted byte-offset checkpoints.
- [x] Session detail, bounded catch-up, continuation, and fork. Fork materialization includes the origin event in the 5,000-event total cap.
- [~] Bounded episodic-memory page views for the local single-user owner; semantic search remains unavailable until embeddings/vector storage are configured in the UI profile.
- [x] Source session IDs and inclusive event-sequence references are returned with each episode.
- [~] Automatic compaction status and bounded failure details are exposed for the current process only; durable compaction history is not implemented.
- [~] 25-item cursor pagination is implemented in the UI; virtualized rendering and session restart reattachment remain pending.

Exit gate: no unbounded browser rendering, no actor-scope widening, and restart/refresh preserves correct persisted state.

### Phase 7. Projects and workspaces
- [x] Current project metadata and governed, bounded file/retrieval views under existing path, symlink, secret, and policy checks.
- [x] Read-only workspace lifecycle, lease/fencing, and validated snapshot metadata views.
- [ ] Workspace transfer, restore, conflict resolution, cleanup, and recovery. Blocked on accepted provider capabilities and owner-run evidence.
- [ ] Bounded byte transfer and conflict-safe atomic apply. Blocked on the same provider/runtime acceptance.
- [ ] Keep remote command controls hidden and COMMAND_TOOL disabled until D-118 acceptance is met.

Exit gate: workspace provider, transfer, result synchronization, lifecycle audit, fencing, and policy integration pass automated and owner-authorized acceptance.

### Phase 8. Evaluation and settings
- [x] Evaluation readiness checks require genuine sessions and owner-authored labels/provenance per D-109 and D-116 D3.
- [x] Read-only provider, consent, budget, and diagnostics settings overview; supported mutations remain in Setup.
- [x] Clearly distinguish qualitative/demo evidence from valid scored evaluation.
- [ ] Evaluation run history and scorer details. Blocked because the active EvalRunner profile has no durable run-history/score-detail API and owner label provenance gates remain incomplete.

Exit gate: every evaluation result links to immutable input evidence and valid label provenance.

### Phase 9. Release acceptance
- [ ] Full CI and dependency/security audit.
- [ ] Browser smoke, keyboard, accessibility, and responsive checks.
- [ ] Empty, normal, maximum-size, malformed, timeout, forbidden, conflict, and partial-success scenarios.
- [ ] Refresh, multi-tab, duplicate action, process restart, and interrupted-operation recovery.
- [ ] Large session/memory rendering and pagination.
- [ ] Local single-user isolation and supported multi-process project-state coordination.
- [ ] No two-user/hosted multi-user claim without a separate identity and authorization design.
- [ ] Live Vercel acceptance last, with explicit owner authorization and credentials.

Exit gate: publish the exact checks run and evidence. CI does not prove live model-provider or Vercel behavior.

## Current implementation snapshot

| Area | Status |
|---|---|
| Phase 2 transport | Implemented and CI-verified on draft PR #230; browser acceptance remains pending in the separate UI-BROWSER loop |
| Phase 3 runtime visibility | Diagnostics, bounded metadata-only tool activity, indexed session discovery and byte-bounded event paging implemented; separate sandbox egress remains blocked |
| Phase 4 provider setup and consent | OpenAI/OpenRouter setup, project-scoped credentials, separate model consents, audit, and recovery tests implemented and CI-verified; sandbox consent remains blocked |
| Browser testing and verification | Pending by owner instruction; no browser or assistive-technology acceptance claimed |
| UI audit and scope | Complete |
| Truthful health and route states | Implemented and CI-verified |
| Vite CLI root arguments | Corrected, CI pending |
| Secure local API | Implemented and CI-verified on draft PR #230; browser acceptance remains pending |
| Runtime capability discovery | Health, capabilities, provider inventory, tools, model egress, budgets, doctor, local limiter state, and governed tool activity metadata implemented |
| Setup/tasks/approvals | Provider setup, durable task lifecycle, policy-owned durable approvals, and corresponding UI implemented on PR #234; current-head CI pending |
| Sessions/memory/projects/workspaces | Indexed sessions, bounded event pages, memory explorer, governed project retrieval, and read-only workspace metadata implemented on PR #234; transfer/restore remains blocked on provider acceptance |
| Browser and accessibility acceptance | Keyboard/focus/reduced-motion/mobile-navigation foundations implemented; real-browser and assistive-technology verification pending |
| Live Vercel acceptance | Deferred to final phase |

## Next implementation slice

1. Design the general durable task store and policy-owned approval persistence on the existing per-project SQLite database; add migration, idempotency, expiry, CAS, restart and cross-process tests before task routes.
2. Design a crash-consistent session catalog and byte-offset event index; preserve JSONL as the authoritative history and test append/index crash windows, restart rebuild and cross-process writers before exposing session routes.
3. Finish memory-page integration tests and CI verification; keep semantic search unavailable until the UI profile has configured embeddings and vector storage.
4. Add task and session UI only after their durable service owners and bounded API contracts pass.
5. Keep browser keyboard/screen-reader/responsive/visual acceptance pending until explicitly resumed; do not run Vercel acceptance yet.

The UI roadmap is subordinate to AGENTS.md, docs/STATE.md, docs/decisions.md, and the active project constraints. Historical roadmap text does not override those sources.

Last reviewed: 2026-12-26. PR #230 implements and CI-verifies the secure local API, active-profile diagnostics, bounded process-local tool activity metadata, OpenAI/OpenRouter setup, separate model consent, and append-only provider audit. CI run #51990619026 passed before the Phase 6 memory follow-on. Fresh CI is pending for the memory routes and UI. Session discovery/event paging remain withheld because current storage APIs do not bound enumeration or I/O. Sandbox consent remains blocked until a sandbox provider and separate consent owner are registered in the active profile. Browser, keyboard, screen-reader, responsive, visual, live-provider, and Vercel acceptance remain pending by owner instruction.

## Phase 5–6 execution ledger — 2026-12-26

Baseline: follow-on branch `feat/ui-phases-5-6-memory-current` is based on latest PR #230 head `16e191c8be966658050823fd3645697189703e90`. PR #230 remains draft and unmerged. The earlier branch `feat/ui-phases-5-6-tasks-sessions-memory` was superseded because it was six commits behind the updated PR #230 base; the active follow-on branch includes the newer governed tool activity changes.

| Loop ID | Goal and acceptance criteria | Status | Evidence / blocker |
|---|---|---|---|
| UI-P5-TASK-CONTRACT | Bounded task DTOs, explicit project/provider scope, budget preview, idempotency contract. | Blocked | No general durable task record/idempotency owner exists. Workspace-session rows are not task lifecycle records. Requires a reviewed task-store migration on the existing per-project SQLite database. |
| UI-P5-TASK-LIFECYCLE | Durable task/session IDs, orchestrator dispatch, ordered plan/subtask/tool/retry/terminal timeline. | Blocked | Orchestrator accepts task/session IDs and emits events, but the UI profile has no durable task owner or active workspace runtime. `COMMAND_TOOL` remains disabled. |
| UI-P5-CANCEL | Race-safe cancellation and terminal-state CAS. | Blocked | Requires durable task state/version and cancellation ownership; otherwise late completion can overwrite cancellation. |
| UI-P5-APPROVAL-STORE | Durable versioned inbox backed by immutable policy snapshots and expiry. | Blocked | PolicyGates pending approvals are process-local. Session-log events are audit records, not a durable compare-and-set inbox. |
| UI-P5-APPROVAL-DECISION | Actor-attributed approve/deny, expiry/stale rejection, CAS and audit. | Blocked | Requires policy-owned durable approval persistence and restart semantics. Hard denials remain non-overridable. |
| UI-P6-SESSION-INDEX | Bounded session discovery. | Blocked | `JsonlStore.list()` materializes every ID. Requires a crash-consistent catalog and restart/cross-process reconciliation. |
| UI-P6-EVENT-RANGE | Byte-bounded indexed event paging. | Blocked | File-backed `readRange()` scans from byte zero; a response page limit does not bound cold I/O. |
| UI-P6-SESSION-OPS | Detail, resume, fork with bounded reads. | Pending | `fork()` currently materializes the complete source session. Keep routes withheld. |
| UI-P6-MEMORY | Bounded episodic pages and source provenance. | In progress | Added `/api/v1/memory/episodes`, strict filters, 1–40 item cap, opaque cursor, field caps, session/fromSeq/toSeq provenance, typed client, and 25-item UI pagination. `runUi` persists to `.harness/memory`. Semantic search is not configured. CI pending. |
| UI-P6-COMPACTION | Compaction state and failure reporting. | In progress | Added `/api/v1/memory/compaction` with counts/status and bounded error text only. Explicitly process-local automatic status, not durable history. CI pending. |
| UI-P5-P6-VERIFY | Focused/integration/cross-process/restart/security/type/lint/docs/full CI. | In progress | Added bounded read-query parser, UTF-8 byte-bounded memory DTOs, route/client tests, and a 40-record API ceiling aligned to the 256 KiB response budget. First CI typecheck found two errors; both are corrected. Fresh GitHub Actions verification is pending. Browser and Vercel acceptance remain deferred. |

### Guardrails

- Keep PR #230 draft and unmerged. The follow-on PR targets the latest PR #230 branch.
- Do not expose arbitrary tool execution or enable `COMMAND_TOOL`.
- Do not expose session routes until enumeration, event reads, and fork I/O are bounded.
- Do not claim task/approval durability until the existing per-project SQLite database and policy owner provide tested persistence/CAS.
- Browser, keyboard, screen-reader, responsive/visual, live-provider, and Vercel acceptance remain pending by owner instruction.

## User-requested complete UI implementation — execution ledger (2026-12-27)

Baseline: PR #233 head `c7d15018a5543a7c11ab23ac20257adfa51a31fd`, based on PR #230 head `16e191c8be966658050823fd3645697189703e90`. This task branch is `feat/ui-phase5-task-approval-api`, created from the PR #233 head. The PR #230 and #233 dependency PRs remain draft and unmerged.

Acceptance: every enabled UI control calls a bounded, typed, same-origin API backed by the active profile; durable operations use project-local SQLite and preserve idempotency, audit, authorization, and fail-closed behavior; unsupported capabilities remain explicitly unavailable; all relevant CI gates pass. Browser and Vercel acceptance remain deferred until implementation work is complete.

| Loop ID | Goal and acceptance criteria | Dependencies | Risk | Status | Evidence and exact blocker |
|---|---|---|---|---|---|
| UI-COMP-00 | Reconcile script.md, current branch/PR dependency chain, decisions, active roadmap, and scope. | Existing UI PRs. | P1 | passed | Read `context.md`, `AGENTS.md`, `prompt.md`, `docs/STATE.md`, `docs/status.md`, `docs/decisions.md`, `docs/FAILURE-LEDGER.md`, `docs/logs/events.jsonl`, `docs/phases.md`, `docs/BUILD-PLAN.md`, `docs/script.md`, UI roadmap/architecture, policy, task/session/memory sources. PR #230 and #233 are open drafts; PR #233 CI #51991121728 passed all mandatory jobs. |
| UI-COMP-01 | Durable task store: project-scoped SQLite records, idempotent creation, bounded pagination, legal lifecycle transitions, cancellation race safety, restart recovery. | SQLiteDatabase; active coding profile. | P1 | in progress | No general task store or task HTTP API exists. Orchestrator and AgentLoop exist; session logs are append-only. |
| UI-COMP-02 | Persistent policy approval inbox: immutable request snapshots, expiry, compare-and-set resolution, actor attribution, append-only audit, restart-safe denial of stale pending work. | UI-COMP-01; PolicyGates. | P1 | pending | Current PolicyGates uses process-local `pendingMap`; no durable approval store or UI decision route exists. Must preserve hard denials and timeout-deny behavior. |
| UI-COMP-03 | Task and approval API/client/UI: create, list, detail, timeline, cancel, approve/deny, loading/error/empty states. | UI-COMP-01/02. | P1 | pending | Existing Tasks and Approvals pages explicitly report APIs as unavailable. |
| UI-COMP-04 | Bounded sessions: indexed enumeration, event cursor paging, details, safe resume/fork. | Session-log storage redesign. | P1 | pending | Existing `list()` materializes all IDs; file-backed range reads still scan the file; `fork()` materializes the full source. |
| UI-COMP-05 | Memory explorer completion: episodes, scoped semantic search only if configured, provenance, compaction state/failures. | Existing episodic API; optional embeddings/vector store. | P2 | pending | Episodic pages exist; semantic search is not configured by the UI profile. |
| UI-COMP-06 | Projects and governed retrieval/file views. | Bounded project/file service APIs and path policy. | P1 | pending | No project UI API currently exists; do not expose filesystem access directly to the browser. |
| UI-COMP-07 | Workspace lifecycle and transfer UI only after provider/runtime transfer capabilities are accepted. | D-118 workspace runtime, transfer, conflict-safe apply, policy. | P1 | blocked | No complete byte transfer/result synchronization or live Vercel acceptance. Keep `COMMAND_TOOL` disabled. |
| UI-COMP-08 | Evaluation run history and provenance-safe scoring; settings for provider, budgets, consent, diagnostics. | EvalRunner read API; existing setup/diagnostic APIs. | P2 | pending | Provider setup and diagnostics exist; evaluation/settings mutations do not. D-109 scoring gates remain binding. |
| UI-COMP-09 | Final debug, full CI, docs reconciliation, PR review. | All implementation loops. | P1 | pending | GitHub Actions only for repository checks. No host commands. |
| UI-COMP-10 | Browser, accessibility, responsive and Vercel acceptance. | Implementation and CI complete; owner-authorized environment. | P2 | deferred | Explicitly kept until last. Deployment readiness is not browser acceptance. |

Non-goals and safety: no host command execution, Docker/WSL/Crabbox, no permissive CORS/LAN binding, no arbitrary tool-execution API, no model/sandbox egress consent reuse, no mock success states, no enabling `COMMAND_TOOL`, and no claim of live Vercel acceptance.


## 2026-12-27 implementation update

| Loop ID | Goal | Status | Evidence / boundary |
|---|---|---|---|
| UI-P5-TASKS | Durable task records, idempotent creation, lifecycle transitions, cancellation, interrupted recovery, indexed timeline, task UI. | Implemented; CI pending | Shared project SQLite migration ledger; one task per session; 500-event task timeline retention; cancellation uses versioned transitions and AbortController. |
| UI-P5-APPROVALS | Persistent approval snapshots, expiry, compare-and-set decisions, owner-scoped pending approvals with TTL expiry, inbox, history. | Implemented; CI pending | PolicyGate remains the decision owner. Old-owner pending approvals are hidden from a new owner's inbox and expire after the configured TTL; startup does not mutate another active process's records. History exposes terminal metadata without request inputs. |
| UI-P6-SESSIONS | Indexed session discovery, bounded event pages, detail, resume/fork. | Implemented; CI pending | Session event summaries exclude raw prompts/tool payloads. Resume creates a new forked session. Fork materialization is capped at 5,000 events. Existing historical JSONL sessions are not automatically backfilled into the catalog. |
| UI-P6-MEMORY | Episodic explorer, provenance, bounded pagination, compaction state. | Existing partial implementation | Semantic search remains unavailable without configured embeddings/vector storage. |
| UI-P7-PROJECTS | Current project metadata, governed file listing and code search. | Implemented; CI pending | Uses fixed read-only retrieval tools with project path confinement and bounded output; no arbitrary file/shell endpoint. |
| UI-P7-WORKSPACES | Workspace lifecycle and snapshot metadata. | Read-only implementation; provider acceptance blocked | Shows durable session/lease/fence and validated snapshot metadata. Transfer, restore, conflict resolution, and atomic apply remain unavailable until provider/runtime acceptance. |
| UI-P8-EVAL | Human evaluation readiness and provenance restrictions. | Readiness UI implemented; scoring blocked | Reads owner labels and checks genuine session references. Current labels do not meet D-109. No scorer API or score output is exposed. D-117 disables the host-side label commit helper. |
| UI-P8-SETTINGS | Provider, consent, budgets, diagnostics. | Implemented | Consolidated read-only settings page; provider and consent mutations remain in the existing Setup flow. |
| UI-BROWSER | Browser, accessibility, responsive, and Vercel acceptance. | Deferred | Must run after all implementation and CI loops, as requested. |

The current branch adds migrations 9–12 to the canonical per-project SQLite migration ledger. Task, approval, session-index, budget, rate-limit, workspace, and snapshot stores now share the same migration sequence. This is required to avoid a database being advanced by one store and rejected by another.

## 2026-12-27 follow-up UI completion pass

This section supersedes the earlier UI-COMP status table above for the current implementation branch. The earlier table records the pre-implementation audit state and is retained as historical context, not as the current code status.

- UI-COMP-01/02/03 and UI-P5-TASKS/UI-P5-APPROVALS: implemented in source with durable task/approval stores, governed routes, typed clients, task and approval screens, cancellation, history, and bounded timelines. Current-branch CI is required before calling them verified.
- UI-COMP-04/UI-P6-SESSIONS: indexed session catalog, bounded safe event pages, detail, resume and fork are implemented. Existing JSONL sessions are not automatically cataloged; on-demand detail/event reads perform bounded catch-up batches, and uncheckpointed legacy projections fail closed rather than trigger a full-file scan. Fork materialization remains capped at 5,000 events.
- UI-COMP-05/UI-P6-MEMORY: memory explorer now includes supported filters for session ID, agent ID, task, outcome and date range, preserves provenance, and paginates with the existing bounded cursor. Semantic/vector search is not configured and is not represented as available. Compaction status remains process-local.
- UI-COMP-06/UI-P7-PROJECTS: current project metadata, bounded file listing and code search use fixed read-only retrieval tools. No arbitrary filesystem or shell route is exposed.
- UI-COMP-07/UI-P7-WORKSPACES: read-only workspace session, lease/fencing and snapshot metadata views are implemented. Provider transfer, restore, conflict resolution, cleanup and atomic apply remain blocked pending accepted provider capabilities and owner-run evidence.
- UI-COMP-08/UI-P8-EVAL/UI-P8-SETTINGS: evaluation readiness checks owner labels and genuine session references; scoring and scorer output remain disabled under D-109/D-117. The Settings page is a read-only runtime/security overview and links to the existing Setup flow for provider and consent changes. EvalRunner has no durable run-history store/API in this profile, so run history and score detail are not fabricated.
- Overview now reports Projects and Workspaces and no longer describes the implemented session/workspace surfaces as unavailable.
- UI-COMP-09: full current-head CI and documentation reconciliation remain in progress. No host commands were run.
- UI-COMP-10: browser, keyboard/focus/screen-reader, responsive visual and live Vercel acceptance remain deferred until implementation and full CI finish, per owner instruction. A Vercel commit status reported a build-rate-limit failure; this is not browser acceptance and does not prove the UI is deployed.

Verification added in this pass: typed API-client coverage for memory filter query serialization; existing memory-route tests cover filter parsing, cursor bounds, provenance and invalid date ranges. The current GitHub Actions CI run must be checked against the latest PR head; no result from an earlier commit is transferable.

### Review follow-up: lifecycle, retention and response integrity

The PR review findings on local API documentation, concurrent UI startup, worker shutdown, session-index growth, timeline polling and silent response truncation have been addressed in source. A project-scoped `.harness/ui-instance.lock` prevents a second UI process from recovering another process's active tasks or approvals. Shutdown stops new task intake, waits for in-flight task creation requests, closes the API, aborts task controllers, awaits tracked workers, then disposes the session projection and profile. The session projection retains at most 1,000 indexed events per session, 20,000 events and 5,000 session catalog entries per project, and reports the retained-history boundary. Task-list DTOs now use 256-character previews, while task-detail returns full bounded text (up to 16,000 characters per field); the transport sanitizer allows 16,000 characters per field and the overall response remains capped at 256 KiB. Evaluation returns at most 100 label details with complete aggregate counts. Polling preserves previously loaded task, session, and approval pages. The hand-maintained local API guide now lists the implemented routes and limitations.

Regression coverage added/updated for worker tracking and task truncation, session-index pruning metadata, evaluation label sampling, project retrieval truncation, and memory filter query serialization. Review threads for these six findings were resolved after the corresponding code/documentation changes. Full CI on the latest PR head remains pending; these changes are not yet CI-verified.


## 2026-12-28 merge and CI update

- [x] Merge PR #230, #233, #234, #225 and #226 after required checks passed.
- [x] Close PR #209, #213 and #219 as superseded according to their reconciliation notes; none were merged.
- [x] Confirm no open pull requests remain.
- [x] Verify post-merge main CI run #2477 on `5ccf7233f598c893c085596db17b26990350d46f`; all required jobs passed.
- [ ] UI-BROWSER: real-browser smoke, routes/direct refresh, keyboard/focus, screen reader, responsive overflow, reduced motion, task/approval/session workflows, multi-tab and restart checks.
- [ ] UI-VERCEL: live Vercel acceptance last, after browser checks and with required owner authorization/credentials.

Security checklist boundary: local loopback and same-origin controls are implemented, but do not constitute user accounts, tenant auth, or RLS. This app has no public registration, password reset, payment, webhook, user-upload, cloud object-storage, or public form surfaces; MFA, CAPTCHA, payment checks, signed webhooks, private buckets, and public-form protections are therefore not product requirements. See Settings > Security for the concise local protections and explicit limits.
