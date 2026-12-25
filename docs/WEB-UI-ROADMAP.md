# Harness UI implementation roadmap

Date: 2026-12-25
Branch: `feat/ui-phase1-accessibility-routes`
Status: Phase 0 verified; Phase 1 automated route and accessibility contracts added. Browser-based accessibility acceptance remains open.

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
- [ ] Add the shared typed API client/error contract after Phase 2 establishes the server contract.

Exit gate: every visible control has a real action; route and health states are tested; browser accessibility acceptance is recorded; no UI label overstates backend capability.

### Phase 2. Secure local HTTP server and API contracts
- [ ] Inspect server/runtime lifecycle integration points and component guides before implementation.
- [ ] Add a loopback-only server lifecycle owned by the Harness process.
- [ ] Enforce strict Host and Origin validation and same-origin requests; no permissive CORS.
- [ ] Protect mutations with an unpredictable per-process token/session mechanism that is never placed in URLs or logs.
- [ ] Define bounded request/response schemas, payload limits, pagination, concurrency limits, and stable error envelopes.
- [ ] Redact secrets and sensitive provider/tool data from all responses and logs.
- [ ] Add contract tests for invalid input, origin/host rejection, mutation protection, redaction, body limits, and shutdown.
- [ ] Expose only capabilities backed by services actually registered in the active profile.

Initial read-only routes, only when backed by a registered service: health, capabilities, doctor, providers, tools, sessions, budgets, and egress. Do not invent endpoints or create weaker service instances outside the active profile.

Exit gate: security tests pass and each endpoint has a documented service owner, schema, bounds, and capability rule.

### Phase 3. Runtime visibility
- [ ] Health and server lifecycle status.
- [ ] Active-profile capability matrix.
- [ ] Doctor diagnostics with redaction.
- [ ] Provider connection state without credential disclosure.
- [ ] Registered tool catalog and governed activity metadata, never arbitrary tool execution.
- [ ] Budget reservations/usage and rate-limit state.
- [ ] Model and sandbox egress status with separate consent destinations.
- [ ] Bounded session list and event paging.

Exit gate: all displayed data comes from live, authorized API responses; empty, unavailable, forbidden, and error states are distinct.

### Phase 4. Provider setup and consent
- [ ] Provider/model selection limited to supported adapters.
- [ ] Credential input and storage through the existing credential store; secret material never returned.
- [ ] One-off connection test with explicit destination/data disclosure.
- [ ] Separate project-level model egress consent and host allowlist.
- [ ] Separate sandbox-provider egress consent and host allowlist.
- [ ] Recovery paths for invalid credentials, unsupported models, timeout, and revoked consent.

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
| UI audit and scope | Complete |
| Truthful health and route states | Implemented; route and health source tests added, CI pending |
| Vite CLI root arguments | Corrected, CI pending |
| Vite critical vulnerability | Open |
| Secure local API | Not started |
| Runtime capability discovery | Not started |
| Setup/tasks/approvals | Not started |
| Sessions/memory/projects/workspaces | Not started |
| Browser and accessibility acceptance | Keyboard/focus/reduced-motion/mobile-navigation foundations implemented; real-browser and assistive-technology verification pending |
| Live Vercel acceptance | Deferred to final phase |

## Next implementation slice

1. Resolve the Vite critical advisory and lockfile consistently.
2. Run fresh full CI and repair any additional failures.
3. Add UI route/health tests and accessibility acceptance.
4. Inspect current server lifecycle and profile wiring, then implement the smallest secure read-only API vertical slice: health and capabilities.
5. Wire only the health/capability data to Overview. Keep all unsupported feature routes visibly unavailable.

The UI roadmap is subordinate to AGENTS.md, docs/STATE.md, docs/decisions.md, and the active project constraints. Historical roadmap text does not override those sources.
