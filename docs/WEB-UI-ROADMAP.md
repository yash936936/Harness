# Harness UI implementation roadmap

Date: 2026-12-26
Branch: `feat/ui-phases-2-4-secure-api`
Status: Phase 0 verified; Phase 1 source-level route/accessibility contracts merged; browser acceptance remains pending. Phase 2 secure transport/API contracts are implemented and automated CI-verified. Phase 3 runtime diagnostics are implemented and verified, while governed tool activity, bounded session discovery/event paging, and sandbox egress remain pending or blocked. Phase 4 OpenAI/OpenRouter setup, model consent, and provider audit are implemented and automated CI-verified; sandbox consent remains blocked on an active-profile sandbox service.

## Execution loop ledger — 2026-12-26

| Loop ID | Goal and acceptance criteria | Dependencies | Risk | Status | Evidence and exact blocker |
|---|---|---|---|---|---|
| UI-P2-API | Secure loopback transport, typed API client, active-profile route ownership, strict DTOs, redaction, body/response bounds, stable errors, shutdown tests. | Phase 1 shell; coding-profile lifecycle. | P1 | passed | PR #230 implements the transport and typed contracts. Route-wide redaction and response-limit tests cover all six custom read routes. CI #51986872293 passed the full platform matrix and required checks. Browser acceptance remains a separate pending loop. |
| UI-P3-DIAG | Expose truthful health/capabilities, bounded provider/tool inventory, doctor, budget, model egress, and local limiter state. | UI-P2-API; active profile services. | P2 | passed | Active-profile health/capabilities, provider/tool inventory, doctor, budgets, model egress, and local limiter snapshot are implemented and covered by CI #51986872293. Shared SQLite rate-window usage is intentionally not reported. |
| UI-P3-SESSIONS | Add bounded session discovery and event paging without exposing payloads or scanning unbounded history. | Session-log storage/index changes. | P2 | Blocked | `SessionLog.list()` materializes all IDs and file-backed `readRange()` scans from the beginning. A page-size cap does not bound I/O. Requires indexed/offset reads and bounded enumeration before an API route can be added. |
| UI-P3-SANDBOX | Expose sandbox provider status and separate project sandbox-egress consent/host allowlist. | Active-profile sandbox provider and separate consent owner. | P1 | Blocked | The coding profile has no registered sandbox provider/consent owner for this UI path. D-117/D-118 require separate model and sandbox destinations. Do not reuse model egress. |
| UI-P4-PROVIDER | Add supported remote provider setup, one-off test, project-scoped credentials, separate binding/model consent, safe revoke/delete/regrant, and failure recovery. | UI-P2-API; existing credential store, provider adapter, EgressPolicy. | P1 | passed | OpenAI/OpenRouter setup, project key namespace, TTL, fail-closed rollback/revocation, consent renewal, provider audit, and unit/HTTP recovery tests are implemented. CI #51986872293 passed the full matrix. Sandbox consent remains a separate blocked dependency. |
| UI-VERIFY | Verify types, lint, focused/full tests, docs drift, security, and supported OS/Node matrix. | All implementation loops. | P1 | passed | GitHub Actions run #51986872293 passed Ubuntu/Windows Node 20.19.0 and 22.12.0, docs/component drift, dependency/security, license inventory, architecture baseline, and ci-pass. No local commands were run. |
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
- [x] Typed client DTO validation covers each exposed response. Shared server serialization/redaction and response-size tests cover all six custom read routes. Session discovery remains unexposed because the current store list operation materializes all session IDs.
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
- [ ] Governed tool activity metadata.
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
- [ ] Bounded task creation with explicit project scope, provider destination, and budget preview.
- [ ] Durable task/session IDs and idempotent submission.
- [ ] Ordered plan, subtask, tool, retry, and terminal events.
- [ ] Cancellation with race-safe terminal state.
- [ ] Durable approval inbox backed by policy-gate snapshots.
- [ ] Explicit approve/deny with expiry, stale-version rejection, actor attribution, and audit events.
- [ ] Safe retry guidance that does not repeat external side effects automatically.

Exit gate: no policy bypass; duplicate submissions are safe; approvals are durable, auditable, expiring, and compare-and-set.

### Phase 6. Sessions and memory
- [ ] Bounded session listing and event range paging.
- [ ] Session detail, resume, and fork using existing SessionLog operations.
- [ ] Memory search and episode views scoped to the authenticated local actor grant.
- [ ] Provenance and source references for memory results.
- [ ] Compaction state and failure reporting.
- [ ] Large-history pagination/virtualization and restart reattachment.

Exit gate: no unbounded browser rendering, no actor-scope widening, and restart/refresh preserves correct persisted state.

### Phase 7. Projects and workspaces
- [ ] Project metadata and governed file/retrieval views under existing path, symlink, secret, and policy checks.
- [ ] Workspace screens only after provider runtime is registered in an accepted profile.
- [ ] Lifecycle, lease expiry, snapshots, transfer validation, conflict state, cleanup, and recovery.
- [ ] Bounded byte transfer and conflict-safe atomic apply only after the transfer implementation is complete.
- [ ] Keep remote command controls hidden and COMMAND_TOOL disabled until D-118 acceptance is met.

Exit gate: workspace provider, transfer, result synchronization, lifecycle audit, fencing, and policy integration pass automated and owner-authorized acceptance.

### Phase 8. Evaluation and settings
- [ ] Evaluation run history and scorer details.
- [ ] Require genuine sessions and owner-authored labels/provenance per D-109 and D-116 D3.
- [ ] Provider, consent, budget, diagnostics, and UI preferences.
- [ ] Clear distinction between qualitative demo evidence and valid scored evaluation.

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
| Phase 3 runtime visibility | Diagnostics verified; governed tool activity metadata, bounded session discovery/event paging, and separate sandbox egress remain pending or blocked |
| Phase 4 provider setup and consent | OpenAI/OpenRouter setup, project-scoped credentials, separate model consents, audit, and recovery tests implemented and CI-verified; sandbox consent remains blocked |
| Browser testing and verification | Pending by owner instruction; no browser or assistive-technology acceptance claimed |
| UI audit and scope | Complete |
| Truthful health and route states | Implemented and CI-verified |
| Vite CLI root arguments | Corrected, CI pending |
| Secure local API | Implemented and CI-verified on draft PR #230; browser acceptance remains pending |
| Runtime capability discovery | Health, capabilities, provider inventory, tools, model egress, budgets, doctor, and local limiter state implemented; governed activity metadata remains pending |
| Setup/tasks/approvals | Provider setup implemented; task lifecycle and durable approvals blocked on a general task store and policy-owned durable approval inbox |
| Sessions/memory/projects/workspaces | Memory episode pages and process-local compaction status implemented on the task branch, CI pending; session discovery/event paging remain blocked; projects/workspaces not started |
| Browser and accessibility acceptance | Keyboard/focus/reduced-motion/mobile-navigation foundations implemented; real-browser and assistive-technology verification pending |
| Live Vercel acceptance | Deferred to final phase |

## Next implementation slice

1. Design the general durable task store and policy-owned approval persistence on the existing per-project SQLite database; add migration, idempotency, expiry, CAS, restart and cross-process tests before task routes.
2. Design a crash-consistent session catalog and byte-offset event index; preserve JSONL as the authoritative history and test append/index crash windows, restart rebuild and cross-process writers before exposing session routes.
3. Finish memory-page integration tests and CI verification; keep semantic search unavailable until the UI profile has configured embeddings and vector storage.
4. Add task and session UI only after their durable service owners and bounded API contracts pass.
5. Keep browser keyboard/screen-reader/responsive/visual acceptance pending until explicitly resumed; do not run Vercel acceptance yet.

The UI roadmap is subordinate to AGENTS.md, docs/STATE.md, docs/decisions.md, and the active project constraints. Historical roadmap text does not override those sources.

Last reviewed: 2026-12-26. PR #230 implements and CI-verifies the secure local API, active-profile diagnostics, OpenAI/OpenRouter setup, separate model consent, and append-only provider audit. This task branch adds bounded episodic-memory and compaction read routes, typed client contracts, and UI rendering; fresh CI is pending. Session discovery/event paging remain withheld because current storage APIs do not bound enumeration or I/O. Sandbox consent remains blocked until a sandbox provider and separate consent owner are registered in the active profile. Browser, keyboard, screen-reader, responsive, visual, live-provider, and Vercel acceptance remain pending by owner instruction.


## Phase 5–6 execution ledger — 2026-12-26

Baseline: PR #230 head `bc1fad195ad458f2f2fcc536038157a24ed9aa27`, based on main `01ba55b7d0792e59adf3734d82b45720c1c9cb57`. This task branch is based on the PR #230 head so the secure API work is available without modifying or merging PR #230.

| Loop ID | Goal and acceptance criteria | Dependencies | Risk | Status | Evidence and blocker |
|---|---|---|---|---|---|
| UI-P5-TASK-CONTRACT | Define bounded task DTOs, project/provider scope, budget preview, and idempotency contract; reject unknown fields and invalid limits. | UI-P2-API; existing task/workspace persistence and orchestrator contracts. | P1 | blocked | No general durable task record/idempotency owner exists. `SQLiteWorkspaceStore` owns workspace sessions and capabilities only; do not repurpose it as a task database. Needs a reviewed task-store migration on the existing per-project SQLite database. |
| UI-P5-TASK-LIFECYCLE | Create durable tasks and sessions, dispatch through the existing orchestrator/runtime, expose ordered status and events. | UI-P5-TASK-CONTRACT; active profile service ownership. | P1 | blocked | Orchestrator supports explicit task/session IDs and events, but there is no durable task lifecycle owner or active workspace runtime in the coding UI profile. `COMMAND_TOOL` remains disabled. |
| UI-P5-CANCEL | Add cancellation with compare-and-set terminal state and race-safe abort propagation. | UI-P5-TASK-LIFECYCLE. | P1 | blocked | Requires durable task state/versioning and a cancellation registry owned by the task runtime; otherwise late completion can overwrite cancellation. |
| UI-P5-APPROVAL-STORE | Provide durable, versioned approval inbox records backed by immutable policy snapshots and expiry. | Existing PolicyGates; SQLite per-project state under D-119. | P1 | blocked | `PolicyGates.pending()` is a process-local Map. Session-log events are audit records, not a durable compare-and-set inbox. Requires the existing policy owner to persist snapshots in the shared per-project SQLite database. |
| UI-P5-APPROVAL-DECISION | Implement actor-attributed approve/deny compare-and-set, expiry/stale rejection and append-only audit. | UI-P5-APPROVAL-STORE. | P1 | blocked | Cannot safely resolve across process restart or reject stale decisions until durable approval records and policy-owned CAS exist. Hard denials remain non-overridable. |
| UI-P6-SESSION-INDEX | Add bounded session discovery using a durable index/cursor; no full directory enumeration or materialized ID list. | SessionLog and D-119 persistence contracts. | P1 | blocked | `JsonlStore.list()` uses `readdir()` and materializes every ID. A durable catalog needs crash-consistent reconciliation with JSONL append; no atomic index owner exists yet. |
| UI-P6-EVENT-RANGE | Add byte-bounded, indexed event range reads and opaque cursor paging. | UI-P6-SESSION-INDEX. | P1 | blocked | `readRange()` scans from byte zero to the requested sequence. A page-size cap alone does not bound cold I/O. Needs a rebuildable byte-offset index with restart/cross-process consistency and byte-ceiling tests. |
| UI-P6-SESSION-OPS | Expose detail, resume and fork through existing SessionLog operations with strict per-session authorization and limits. | UI-P6-SESSION-INDEX; UI-P6-EVENT-RANGE. | P2 | pending | `fork()` currently materializes the complete source session. Keep routes withheld until bounded read/fork contracts exist. |
| UI-P6-MEMORY | Expose bounded episode views with source provenance for the local owner. | UI-P2-API; persistent episodic page index. | P1 | in progress | Added `/api/v1/memory/episodes` with strict filters, 1–100 item cap, opaque cursor and session/fromSeq/toSeq provenance; UI requests 25 items. `runUi` configures `.harness/memory`. Focused tests are added but not yet CI-verified. Semantic search is unavailable because embeddings/vector storage are not configured by this UI profile. |
| UI-P6-COMPACTION | Expose compaction state and failure reporting without exposing episode content. | Memory compaction owner. | P2 | in progress | Added `/api/v1/memory/compaction`, returning only current-process automatic-compaction metadata and bounded error text. It explicitly does not claim durable history and resets on process restart. Focused tests are added but not yet CI-verified. |
| UI-P5-P6-VERIFY | Focused, integration, cross-process, restart, concurrency, security, type/lint/docs and full CI verification. | All implementation loops. | P1 | in progress | Added bounded read-query parsing, API/client/UI memory routes, and route/client tests. No checks have run for this branch yet; GitHub Actions is required. Browser/accessibility and Vercel acceptance remain deferred. |

### Non-goals and guardrails

- Keep PR #230 draft and unmerged. This task uses a separate branch based on its current head.
- Do not expose arbitrary tool execution or enable `COMMAND_TOOL`.
- Do not claim task/approval persistence until it is backed by the existing SQLite project store and cross-process tests.
- Do not expose session APIs until both enumeration and event I/O are bounded, including cold-start/rebuild behavior.
- Preserve immutable policy approval snapshots, hard denials, budget reservations, actor grants, redaction, and project isolation.
- Keep browser, keyboard, screen-reader, responsive/visual, live-provider, and Vercel acceptance pending.



### Initial source review — 2026-12-26

The first implementation pass is intentionally gated on service ownership and bounded persistence:

- `src/bundles/session-log/store.ts`: `JsonlStore.list()` calls `readdir()` and materializes all session filenames. `readRange()` streams from the beginning of the selected JSONL file until it reaches the requested range. A response page limit does not bound either operation's cold I/O. `SessionLog.fork()` calls `read()` and materializes the full source session.
- `src/bundles/policy-gates/index.ts`: pending approvals are held in a process-local `Map`. The session log records pending/resolved events, but the current `pending()` view is not a durable, versioned inbox and cannot safely support restart recovery or compare-and-set decisions.
- `src/bundles/app-core/workspaces.ts` and `workspace-runtime.ts`: SQLite-backed workspace session/lease metadata and idempotent workspace creation exist. They are not a general task record/approval store and must not be repurposed by assuming a workspace session is a task lifecycle record.
- `src/bundles/orchestrator/types.ts`: planning and execution already accept explicit session/task IDs, explicit allowed-tool ceilings, abort signals, and bounded retries. The UI must call this existing orchestrator and preserve the no-retry-after-side-effect rule; it must not construct a second executor.
- `src/bundles/memory/episodic.ts`: episodic page cursors are bounded in result size and use the persistent store's `queryPage` when available. The fallback scans the full episode stream. The route must verify persistent-store support and enforce actor scoping before exposing pages.
- `src/bundles/memory/compaction.ts`: compaction is a serialized operation with a durable promotion ledger when configured, but the UI-facing status contract still needs to be defined without exposing episode contents or claiming a completed run from a stale in-memory result.

No Phase 5 or Phase 6 production route has been added in this pass. These are confirmed source-level constraints, not live runtime test results. Next safe implementation work is to design the SQLite-owned task and approval records and the session-index/range-read persistence contract, add regression tests, then wire the API and UI to those owners.
