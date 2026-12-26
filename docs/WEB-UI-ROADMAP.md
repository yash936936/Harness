# Harness UI implementation roadmap

Date: 2026-12-26
Branch: `feat/ui-phases-2-4-secure-api`
Status: Phase 0 verified; Phase 1 source-level route/accessibility contracts merged; browser acceptance remains pending. Phase 2 transport and API integration are in progress. Phase 3 diagnostics are partially implemented; session list and event paging remain pending until storage reads are bounded. Phase 4 OpenAI/OpenRouter setup and model consent are partially implemented; sandbox consent remains blocked on an active-profile sandbox service.

## Execution loop ledger — 2026-12-26

| Loop ID | Goal and acceptance criteria | Dependencies | Risk | Status | Evidence and exact blocker |
|---|---|---|---|---|---|
| UI-P2-API | Secure loopback transport, typed API client, active-profile route ownership, strict DTOs, redaction, body/response bounds, stable errors, shutdown tests. | Phase 1 shell; coding-profile lifecycle. | P1 | In progress | Implemented on draft PR #230 with focused tests. Latest full CI and docs checks are pending. Full route-by-route response/redaction matrix remains incomplete. |
| UI-P3-DIAG | Expose truthful health/capabilities, bounded provider/tool inventory, doctor, budget, model egress, and local limiter state. | UI-P2-API; active profile services. | P2 | In progress | Doctor and rate-limit snapshot code/tests are present. CI pending. Shared SQLite rate-window usage is intentionally not reported. |
| UI-P3-SESSIONS | Add bounded session discovery and event paging without exposing payloads or scanning unbounded history. | Session-log storage/index changes. | P2 | Blocked | `SessionLog.list()` materializes all IDs and file-backed `readRange()` scans from the beginning. A page-size cap does not bound I/O. Requires indexed/offset reads and bounded enumeration before an API route can be added. |
| UI-P3-SANDBOX | Expose sandbox provider status and separate project sandbox-egress consent/host allowlist. | Active-profile sandbox provider and separate consent owner. | P1 | Blocked | The coding profile has no registered sandbox provider/consent owner for this UI path. D-117/D-118 require separate model and sandbox destinations. Do not reuse model egress. |
| UI-P4-PROVIDER | Add supported remote provider setup, one-off test, project-scoped credentials, separate binding/model consent, safe revoke/delete/regrant, and failure recovery. | UI-P2-API; existing credential store, provider adapter, EgressPolicy. | P1 | In progress | OpenAI/OpenRouter setup, project key namespace, TTL, fail-closed rollback/revocation, consent renewal, and race tests are implemented on PR #230. CI pending; integrated provider setup route tests have been added. Append-only provider setup audit implementation is present; verification remains pending. |
| UI-VERIFY | Verify types, lint, focused/full tests, docs drift, security, and supported OS/Node matrix. | All implementation loops. | P1 | In progress | GitHub Actions only under D-117. PR-head run #51983458006 for commit a56bb14d6068bf6869d18245d6f4802fd42e6059 is pending; no pass is claimed. No local commands were run. |
| UI-BROWSER | Verify routes, refresh, keyboard/focus, reduced motion, responsive layout, screen reader, and visual behavior in a real browser. | UI-P2-API and a verified preview/browser environment. | P2 | Pending | Explicitly kept pending by owner instruction. The PR-head Vercel deployment status completed successfully for commit a56bb14d6068bf6869d18245d6f4802fd42e6059. This confirms deployment completion only, not page behavior. Browser and assistive-technology acceptance remain pending by owner instruction; no browser verification was attempted. |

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
- [ ] Complete server-side DTO validation and redaction tests for every exposed route; session discovery remains unexposed because the current store list operation materializes all session IDs.
- [~] Add the shared typed frontend API client/error contract and connect the health/capability routes (CI pending).
- [ ] Verify full contract tests and CI (the first PR typecheck exposed provider-config/test typing errors and unused test parameters; fixes are committed, but the latest full CI result is still pending).

Initial read-only routes, only when backed by a registered service: health, capabilities, doctor, providers, tools, budgets, and egress. Session routes remain withheld until the store provides bounded enumeration and reads. Do not invent endpoints or create weaker service instances outside the active profile.

Exit gate: security tests pass and each endpoint has a documented service owner, schema, bounds, and capability rule.

### Phase 3. Runtime visibility
- [~] Health and server lifecycle status (CI pending).
- [~] Active-profile capability matrix (CI pending).
- [~] Doctor diagnostics with redaction, backed by the active BudgetGate, existing credential store, active egress policy, provider inventory, and model rate limiter (CI pending).
- [~] Configured provider binding inventory without credential disclosure (not a connection test or health claim; CI pending).
- [~] Provider setup state and one-off connection test without credential disclosure. It reports configured/active state, not ongoing live health (CI pending).
- [~] Registered tool catalog, read-only; no arbitrary tool execution endpoint (CI pending).
- [ ] Governed tool activity metadata.
- [~] LLM budget usage and configured limits from the active BudgetGate (CI pending).
- [~] Local rate-window usage, local in-flight/pending counts, and configured concurrency limits. Shared SQLite window usage across processes is not exposed (CI pending).
- [~] Model-provider project egress consent and allowlist status (CI pending).
- [ ] Sandbox-provider egress status with a separate consent destination. Blocked until a sandbox provider and its consent owner are registered in the active profile; do not reuse model egress.
- [ ] Bounded metadata-only event paging. The current file-backed `readRange()` scans from the beginning of the session file, so a 100-event return limit does not bound I/O. Do not expose it until the storage layer adds indexed/offset reads or a strict byte ceiling.
- [ ] Bounded session discovery/listing; the current `SessionLog.list()` materializes the full ID list and is not exposed.

Exit gate: all displayed data comes from live, authorized API responses; empty, unavailable, forbidden, and error states are distinct.

### Phase 4. Provider setup and consent
- [~] Provider/model selection limited to supported OpenAI-compatible adapters: OpenAI and OpenRouter, with fixed HTTPS hosts (CI pending).
- [~] Credential input and storage through the existing keychain-first/file-fallback credential-store implementation; secret material is never returned to the browser (CI pending).
- [~] One-off connection test with explicit destination/data disclosure and a separate remote-test acknowledgement (CI pending).
- [~] Separate provider-binding consent and project model-egress consent; the saved provider host is the only model-egress host enabled on process restart (CI pending).
- [~] Namespace provider credentials and binding consent by project identity to prevent keychain cross-project collisions (CI pending).
- [~] Expire pending one-off test credentials automatically and clear pending tests on project/binding consent revocation or provider deletion (CI pending).
- [~] Revoke project egress before binding-consent persistence/deletion so credential-store failures do not leave remote egress enabled (CI pending).
- [~] Allow explicit project-consent renewal only when binding consent remains and the saved provider host is on the active allowlist (CI pending).
- [ ] Separate sandbox-provider egress consent and host allowlist. Blocked on active-profile sandbox provider/consent ownership.
- [x] Add an append-only project-local provider-setup audit trail for started/succeeded/failed test/save/grant/revoke/delete outcomes. It accepts only fixed event fields, excludes keys and free-form errors, serializes appends under a cross-process lock, rejects symlinks/hard links/permissive Unix modes, and stops at 8 MiB without deleting history.
- [~] Add integrated HTTP route tests for invalid credentials, unsupported-model responses, timeout responses, interrupted saves, revoked consent, and audit redaction. New tests are committed; full CI is pending.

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
| Phase 2 transport | In progress: loopback API, same-origin static serving, `harness ui` lifecycle, typed client, doctor/provider setup routes; latest CI pending |
| Phase 3 runtime visibility | Partially implemented: health, capabilities, provider inventory, read-only tools, model egress, budgets, doctor and local rate-limit state; session discovery, event paging, and sandbox egress remain pending |
| Phase 4 provider setup and consent | Partially implemented: OpenAI/OpenRouter one-off tests, credential storage, binding consent, and project model-egress consent; sandbox consent and integrated recovery tests remain pending |
| Browser testing and verification | Pending by owner instruction; no browser or assistive-technology acceptance claimed |
| UI audit and scope | Complete |
| Truthful health and route states | Implemented; route and health source tests added, CI pending |
| Vite CLI root arguments | Corrected, CI pending |
| Secure local API | In progress on draft PR #230; initial typecheck failures were corrected, latest full CI pending |
| Runtime capability discovery | Health, capabilities, provider inventory, tools, model egress, and budget status implemented; remaining diagnostics pending |
| Setup/tasks/approvals | Not started |
| Sessions/memory/projects/workspaces | Not started |
| Browser and accessibility acceptance | Keyboard/focus/reduced-motion/mobile-navigation foundations implemented; real-browser and assistive-technology verification pending |
| Live Vercel acceptance | Deferred to final phase |

## Next implementation slice

1. Complete PR #230 CI and repair every failing typecheck, lint, test, docs, and security job.
2. Add indexed/offset session event reads with byte and page bounds, then add bounded session discovery without materializing an unbounded ID list; keep event payloads out of the browser API.
3. Resolve sandbox-provider status/consent through the active profile's real sandbox owner; do not create a parallel consent service or merge it with model egress.
4. Add integrated provider setup failure/recovery tests and complete DTO/redaction coverage for every exposed API route.
5. Run fresh full CI and fix every failure. Browser testing, screen-reader checks, and visual verification remain pending until explicitly resumed.

The UI roadmap is subordinate to AGENTS.md, docs/STATE.md, docs/decisions.md, and the active project constraints. Historical roadmap text does not override those sources.

Last reviewed: 2026-12-25. PR #230 includes active-profile doctor diagnostics, local rate-limit visibility, and partial OpenAI/OpenRouter setup with separate model consent. Session list/event paging was withheld after review found the existing readRange scans the full file. Sandbox consent, bounded session storage APIs, integrated recovery tests, and full CI remain pending. Browser and screen-reader acceptance remains pending by owner instruction.
