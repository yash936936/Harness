## 2026-12-31 B8 hardening implementation (C12-C15)

PR #250 remains open and unmerged. The B8 implementation has been added to the existing B5-B7 branch to keep the build-plan sequence in one task PR. Latest B8 source head: `c5caaf21f527550e7c077e5813a9b46c2b69cb26`. Required GitHub Actions verification is pending; no B8 loop is marked built or tested yet.

| Loop | Implementation | Verification |
|---|---|---|
| C12 | 256-character task-list previews, full bounded task detail, 16,000-character sanitizer limit, 256 KiB response ceiling. | Regression test covers 100 long Hindi tasks over two 50-item pages and full detail. CI pending. |
| C13 | One-time 256-bit startup secret, exact same-origin POST exchange, constant-time digest comparison, replay rejection, shared same-origin session token across browser tabs. | Tests cover missing origin, wrong secret, replay, legacy GET refusal and web-client bootstrap. CI pending. |
| C14 | FIFO task queue, one active task, 100 pending-task ceiling, shutdown dispatch guard, persistent daily request/token defaults. | Regression test holds the first task and confirms the second stays queued; profile test checks daily budgets. CI pending. |
| C15 | Confidence field explicitly describes the model's own estimate and says it cannot authorize a write. | Schema test added; existing independent-signal and hold tests remain. CI pending. |

No local development commands were run. Browser testing remains pending under the owner's prior direction. Real provider, AGM, MCP and deployment acceptance remain separate pending gates.

---

## 2026-12-30 B5-B7 built and CI verified

D-122 was approved by the owner on 2026-12-30. PR #250 carries the B5 reconciliation plus B6 external-memory and B7 MCP/Settings implementation. Latest implementation head: `52549223164cece7af08c7fbdc5ae58ddc2067ec`; the current follow-up commit changes documentation only. PR remains open and unmerged.

**Required CI:** implementation run #52772814926 and documentation follow-up run #52774175915 passed all required jobs. Ubuntu Node 20/22: 1,796 passed, 19 skipped (105 files passed, 1 skipped). Windows Node 20/22: 1,768 passed, 47 skipped (104 files passed, 2 skipped). TypeScript, UI build, lint, docs/component drift, license inventory, secrets/dependencies and architecture performance baseline passed. The acceptance-gates job was explicitly NOT RUN.

| Loop | Implementation | Verification |
|---|---|---|
| B5 M6-M8 | Reconciles provider setup, credential references, consent lifecycle, authenticated setup routes and model-pool UI from the B4 integration branch onto current main. | Built; CI green. Browser acceptance remains pending. |
| B6 E1-E5 | Adds AGM REST adapter, bounded pre-plan recall, fenced untrusted results, read-only `memory_search`, approval-gated `memory_write`, SQLite consent/settings, and opt-in idempotent task summaries with per-write approval. | Built; adapter, persistence, consent and agent-recall tests pass. No real AGM endpoint tested. |
| B7 E6-E8 | Adds MCP Streamable HTTP adapter pinned to `@modelcontextprotocol/client@2.5.0`, maps only search/write tools, and adds Settings plus task-page recall UI. MCP stdio is prohibited. | Built; loopback, mapping and untrusted-data tests pass. No real MCP server or browser test run. |

Security boundaries: endpoints must use literal loopback IPs; redirects are rejected; response sizes and result counts are bounded; endpoint consent is separate from model-provider egress; secrets stay in CredentialStore; retrieved text is fenced as untrusted; all memory writes require approval. External memory is off by default.

T1 browser acceptance, T4 live model-pool acceptance, T5 real AGM, T6 real MCP, live-provider acceptance, accessibility, and Vercel deployment remain pending. No real credentials or live external-memory requests were used.

---

## 2026-12-30 B5-B7 implementation after D-122 approval

D-122 was approved by the owner on 2026-12-30. PR #250 now carries the B5 reconciliation plus B6 external-memory and B7 MCP/Settings implementation on one branch. Latest head at this update: `99798cd0dd239860bddca2565b84bb1197578e9b`. Required PR-head CI is pending; B5-B7 remain in progress, not built or tested.

| Loop | Implementation | Verification |
|---|---|---|
| B5 M6-M8 | Reconciles provider setup, credential references, consent lifecycle, setup routes and model-pool UI from the B4 integration branch onto current main. | Original PR #248 had 10/10 checks successful, but acceptance gates were NOT RUN. Fresh PR #250 CI pending. |
| B6 E1-E5 | Adds AGM REST adapter, bounded pre-plan recall, fenced untrusted results, `memory_search`, approval-gated `memory_write`, SQLite consent/settings, and opt-in idempotent task summaries with per-write approval. | Adapter, persistence and consent lifecycle tests added. PR #250 CI pending. No real AGM endpoint tested. |
| B7 E6-E8 | Adds MCP Streamable HTTP adapter pinned to `@modelcontextprotocol/client@2.5.0`, maps only search/write tools, and adds Settings plus task-page recall UI. MCP stdio is prohibited. | Loopback validation and mapping tests added. PR #250 CI pending. No real MCP server or browser test run. |

Security boundaries: endpoints must use literal loopback IPs; redirects are rejected; response sizes and result counts are bounded; endpoint consent is separate from model-provider egress; secrets stay in CredentialStore; retrieved text is fenced as untrusted; all memory writes require approval. External memory is off by default.

T1 browser acceptance, T4 feature acceptance, live-provider/AGM/MCP acceptance, accessibility, and Vercel deployment remain pending. No host commands, real credentials, or live external-memory requests were used.

---

## 2026-12-30 B4 mainline reconciliation

B3 PR #242 and D-121 PR #243 are merged into `main`. B4 PR #246 was merged into its integration branch; the B4-only tree was then reconciled onto current `main` in PR #249 so the final change set does not depend on the already-merged B3 branch. PR #249 currently targets `main` and is mergeable. Its source implementation matches the B4 head previously verified by CI run #2814; fresh CI on the reconciled PR head is still required before merging.

B5 PR #248 remains stacked on the original B4 branch. Its latest CI failure was a stale assertion in `test/model-adapter.test.ts`: after disposing the model-pool hook, no default provider is configured, so direct completion must reject with a configuration error. The assertion now checks that contract in commit `2bbb784749cfb4afdea70a605a233643de2b9466`. Fresh PR-head CI has not yet been observed. B5 remains unverified until it passes.

T4 feature acceptance, browser T1, live-provider owner acceptance and Vercel deployment acceptance remain separate pending gates. No host commands or live provider credentials were used.

---

## 2026-12-30 B4 CI correction ledger

| Loop | Finding | Status | Evidence |
|---|---|---|---|
| B4-MIGRATION | B3 already uses migration 17 for task write diffs. B4 reused 17 for model-pool state, breaking the shared SQLite ledger. B4 model-pool migration is now version 18. | corrected; CI matrix pending | PR #246 run #2778: Ubuntu Node 20 and 22 test jobs passed; Windows jobs still running |
| B4-ACCOUNTING-TEST | The accounting fixture set per-task token/cost ceilings above daily ceilings. Config validation correctly rejected it. The test now uses consistent task/day limits and distinct task IDs to exercise shared daily reservations. | corrected; latest CI running | PR #246 head 979bfbcb7e29e8ab73415ac6d2826fa8aa280e53, run #2778 |
| B4-VERIFICATION | Generated component docs, dependency/security checks and architecture benchmark passed on run #2778. Windows verification remains in progress. | in progress | PR #246 run #2778 |

PR #246 run #2812 passed the full required matrix after the escalation and SessionLog fixes: Ubuntu/Windows Node 20/22 typecheck, UI build, lint and tests; docs/component drift; dependency/security; license inventory; architecture performance baseline; and ci-pass. B4 is built, not tested. T4 feature acceptance has not started. T1 browser acceptance remains deferred. No local commands or live-provider requests were run.

---
## 2026-12-30 Build-plan B4 model-pool core (M1-M5 implementation)

Working branch: `feat/buildplan-b4-model-pool-core-2026-12-29-v2`, draft PR #246 stacked on B3 PR #242. D-121 is approved by the owner; orchestration remains disabled by default and live provider use still requires separate binding and project-host consent.

| Loop | Work added | Verification status |
|---|---|---|
| M1 | Small/Medium/Large tiers, logical roles and capabilities; strict config validation; per-entry request/concurrency/context/token/USD limits; tier bounds; disabled-by-default `ctx.modelPool` registration after `ctx.llm`. Static config cannot grant consent; private hosts and local inference providers are rejected. | Config/profile tests committed; current-head CI pending. |
| M2 | Injected-clock provider health state machine with ready/cooling/exhausted/blocked/disabled states, bounded exponential backoff, provider retry-after, quota reset and stop/skip failure classes. | State-machine tests committed; current-head CI pending. |
| M3 | Deterministic routing by tier, task, complexity, role, capability, risk, data class, context, token budget, latency, consent, provider registration and host allowlist. Bounded failover tries each entry once and honors cancellation. | Router and attempt-runner tests committed; current-head CI pending. |
| M4 | Per-entry sliding-window/daily request limits, concurrency/pending caps, token/USD reservations, actual-usage settlement and append-only `model.pool.attempt` SessionLog events. | Accounting tests committed; current-head CI pending. |
| M5 | Migration 17 adds provider-health and task/day token/USD reservation tables to the canonical project SQLite ledger. Health is restored before first execution; reservations are bounded, settled and released; completed task scopes are cleared safely. | SQLite persistence, legacy migration, competing-reservation and health-restoration tests committed; current-head CI pending. |

The first M3/M4 CI run exposed eight test failures. The unsupported fixture field, cost-budget test setup and tier-bound error precedence were corrected. The next run exposed a stale generated component inventory; it was regenerated using the repository's generator rules. CI run #2764 failed typecheck on all four OS/Node jobs because the attempt runner did not retain its options object for the health-persistence callback. The constructor now stores those options; fresh PR-head CI run #2767 is queued. No local development commands, host subprocesses, browser acceptance or live provider acceptance were run.

B4 remains `todo` in [BUILD-PLAN.md](BUILD-PLAN.md) until required CI checks are green. T4 feature acceptance has not started; per D-120, build first, then test feature by feature. T1 browser acceptance remains deferred.

---

## 2026-12-29 Build-plan B3 review changes (implementation in progress)

PR #242 remains open. C9-C11 are built and PR-head CI run #2686 passed all mandatory jobs. B3 remains `built`, not `tested`, until T3 acceptance passes; browser T1 remains deferred.

| Loop | Work added | Verification status |
|---|---|---|
| C9 | Approval content is joined from the immutable content table during both decision validation and post-CAS read. | Joined-content regression correction present; PR-head CI #2686 passed. |
| C10 | Durable `waiting_approval` task state; migration 16 rebuilds the task status constraint and active-session index; approval inbox returns a live pending count for the navigation badge; full approval content is fetched in bounded redacted pages and hash-verified before approval; `harness ui --approval-timeout-ms` configures the wait. Cancellation and restart recovery include approval-waiting tasks. | Regression tests added; PR-head CI #2686 passed. |
| C11 | Successful `write_file` and `edit_file` calls append redacted `file.change` events with before/after SHA-256 hashes. Migration 17 stores full redacted diffs in a per-task SQLite table and serves bounded UTF-8 pages with SHA-256 verification; task timelines keep a small preview. | Regression tests added; CI pending. |

No full test pass, browser acceptance, or deployment is claimed. T1 browser acceptance remains deferred. No host commands or subprocesses were run.

---

## 2026-12-29 Build-plan B2 agent can work (tested)

Baseline: B1 PR #239 was squash-merged to `main` as `0e0f573b4752211a993aaa5b01194b0cee361882` after CI #2505 passed. B2 PR #240 was squash-merged to `main` as `0b43a272c40e68e5e8956a497ff9ad655a42a980`. Final PR-head CI run #2544 passed all mandatory jobs on head `a5fc75a4a097e8104e212eaec012019d2997dae1`; T2 acceptance regressions passed.

| Loop | Outcome | Dependencies | Risk | Status | Evidence and blocker |
|---|---|---|---|---|---|
| B2-C7 | Expose bounded in-process project list/search tools to the coding agent, with path confinement and secret/internal-path exclusions; no subprocess. | B1 profile and tool registry. | P1 | tested | LocalTools search_code/list_code_files run in-process; no Subprocess or RetrievalGrep is loaded. Agent discovers and edits an unknown path. Secret/symlink exclusions and the 10,001-entry traversal cap pass in CI #2537. |
| B2-C8 | Allow multiple sequential tasks per session, at most one active; carry bounded, fenced prior prompts/results into planner and agents. | Durable task store and session log. | P1 | tested | Migration 14 adds an active-only unique project/session index. Sequential continuation, legacy history, fork cutoffs, nested forks and 8,000-character nonce-fenced planner/agent context pass in CI #2537. |

Non-goals: do not enable `COMMAND_TOOL`; do not load Subprocess, RetrievalGrep, RetrievalRank or legacy RetrievalTools in the coding profile; do not run browser or live-provider acceptance here. B1 PR #239 is merged; T1 browser acceptance remains deferred.

## 2026-12-29 Build-plan B1 core unblock (merged)

Baseline: B1 merged to main as `0e0f573b4752211a993aaa5b01194b0cee361882`; latest B1 CI #2505 passed. Working branch: `fix/buildplan-b1-core-unblock-2026-12-29`. B0 and B1 are complete.

| Loop | Outcome | Dependencies | Risk | Status | Evidence and blocker |
|---|---|---|---|---|---|
| B1-C1 | Preserve budget token counts and credential source while removing exact secret fields. | Local API sanitizer. | P1 | built | Exact canonical field-name set and separator normalization added; sanitizer regression test passes in CI #2505. |
| B1-C2 | Empty first memory page succeeds in a fresh project. | Episodic JSONL store. | P1 | built | Directory creation added before page lock with symlink-parent checks; fresh-project regression test passes in CI #2505. |
| B1-C3 | Direct load, navigation and browser history share route-entry loading. | Web router. | P2 | built | Central route-entry function added for Projects, Workspaces and Evaluation; source-contract test passes in CI #2505. |
| B1-C4 | Timeline follows selected task and polls while empty. | Task API. | P1 | built | Timeline ownership/reset and empty-page refresh added; regression source contract passes in CI #2505. |
| B1-C5 | Task form drafts and errors survive background polling. | Task polling/render lifecycle. | P2 | built | Draft state is retained across renders; polling no longer clears errors; regression source contract passes in CI #2505. |
| B1-C6 | Expired process token is refreshed once after a token-specific 403. | Local API session bootstrap. | P1 | built | Client retries once only for a forbidden response explicitly identifying a stale session token; unit test passes in CI #2505. |

PR #239 was squash-merged to `main` as `0e0f573b4752211a993aaa5b01194b0cee361882`. Latest PR-head CI run #2505 passed all mandatory jobs on head `a80d363f311e9f546affb7c40c4e3729071400d8`; B1 is merged. T1 browser acceptance remains deferred. T1 browser acceptance remains deferred per owner direction and is not claimed as passed. The structured event-log append is blocked because `scripts/events/log-event.mjs` cannot be run on the host under D-117 and the approved remote event bridge is not available; the append-only log was not edited manually.

## 2026-12-28 Audit and feature roadmap

Audited `b97c35c9`, added specs, roadmap, build plan, test plan and builder prompts (docs only). Old ROADMAP, BUILD-PLAN and STATE moved to `docs/archive/`. No source changes. Event-log line not written.

## 2026-12-28 Harness UI merge and verification status

Main commit: `5ccf7233f598c893c085596db17b26990350d46f`. Post-merge GitHub Actions run #2477 passed: Ubuntu and Windows on Node 20.19.0 and 22.12.0, architecture performance baseline, docs/component drift, dependency/security checks, license inventory, and ci-pass.

Merged PRs: #230 (secure local API and provider setup), #233 (episodic memory), #234 (durable tasks, approvals, sessions and control-room UI), #225 (append-only event-history reconciliation), and #226 (memory performance/reindex profiling). Superseded PRs #209, #213, and #219 were closed without merging, following their own reconciliation notes. No open PRs remain.

The UI implementation is source- and CI-verified. Browser behavior, keyboard/screen-reader accessibility, responsive visual acceptance, multi-tab/restart workflows, and live Vercel acceptance have not yet been verified. Vercel acceptance remains last. Keep `COMMAND_TOOL` disabled; workspace transfer/restore/conflict-safe apply remain blocked by D-117/D-118 provider acceptance. Semantic memory search remains unavailable without embeddings/vector storage. Evaluation scoring/history remains unavailable under D-109 and the current EvalRunner API.

Security boundary: Harness is a single-user local application. The server binds to IPv4 loopback, validates Host and fetch-site/origin boundaries, rejects CORS, requires a process token for mutations, rate/concurrency/body/query/response bounds requests, validates DTOs server-side, sanitizes/redacts responses, applies CSP/frame/nosniff/referrer/cache headers, and uses project/owner-scoped parameterized SQLite stores. Read routes are not account-authenticated; loopback/same-origin is not tenant isolation. Do not expose the server to a LAN or hosted users without a separate identity/authorization design. HTTPS/HSTS, MFA, password reset, CAPTCHA, payment security, signed webhooks, private cloud buckets, public waitlist/contact forms, and multi-tenant RLS are not applicable to the current local-only product boundary.

UI source audit: simple sans-serif typography is enforced, decorative nav/status icons were removed, the overview is focused on the active runtime, unknown routes have a custom not-found view, route titles/meta description/favicon are present, responsive menu and reduced-motion styles exist, and success/error/loading/empty states are implemented for supported workflows. Source-level assertions and CI are not browser acceptance. Broken links, actual mobile overflow, keyboard/focus behavior, screen-reader announcements, image optimization/alt text, and interaction regressions remain pending real-browser verification. Analytics/cookie consent and marketing surfaces (FAQs, reviews, contact, waitlist, payment thank-you page) are intentionally not added to this local-first control room.

The task's structured event-log append was not executed because the repository requires `scripts/events/log-event.mjs` and host command execution is prohibited by D-117; no event-log line was hand-written. Record the event through the approved remote execution workflow when available.

---


## 2026-12-26 Harness UI Phases 2 to 4 execution, current

- Main baseline: `01ba55b7d0792e59adf3734d82b45720c1c9cb57`; post-merge main CI run #1780 passed. Work remains on draft PR #230, branch `feat/ui-phases-2-4-secure-api`.
- Phase 2 adds the loopback-only HTTP server, same-origin static serving, `harness ui` lifecycle, typed API client, bounded request/response/static-asset handling, Host/Origin/session-token enforcement, response redaction, route validators, and active-profile service routes.
- Phase 3 adds doctor diagnostics backed by the active BudgetGate, existing credential store, egress policy, provider inventory, and model rate limiter. The limiter snapshot reports local rolling-window and concurrency state only; shared-store counts across processes are not exposed. The Tools route renders a bounded read-only catalog; it does not expose tool execution. Session list and event paging are withheld: `SessionLog.list()` materializes all IDs and file-backed `readRange()` scans from the beginning of the JSONL file, so a response page cap would not bound I/O.
- Phase 4 adds OpenAI/OpenRouter one-off connection tests, project-namespaced credential persistence, provider-binding consent, project model-egress consent, explicit consent renewal, and revoke/delete controls. Pending test keys expire automatically; revocation clears pending tests and disables egress before credential writes. Consent-generation checks cancel in-flight tests/saves/renewals, a save lock prevents duplicate commits, and delete-generation rollback cannot restore a deleted credential. The provider is loaded and its host allowlist is active only after restarting the UI process. A separate append-only provider-setup audit log now records started/succeeded/failed test, save, project-consent, binding-revocation, and delete events in `.harness/provider-setup-events.jsonl`. It accepts fixed provider/host/action metadata only, excludes keys and free-form errors, serializes no-follow appends under a cross-process lock, rejects incomplete tails, and stops at 8 MiB without rotating history. Failed test keys are not retained or registered as redaction secrets; failed provider error messages are scrubbed before return.
- A partial-save failure revokes project model-egress consent. Saving is refused when a supported remote provider is already registered, but local providers such as Ollama may coexist with the new remote binding.
- Added regression coverage for rate-limit snapshots, bounded read query validation, provider setup consent/rollback, failed-key redaction, local-provider coexistence, and project-scoped credential isolation. The initial CI typecheck and generated component-index findings were corrected and recorded as resolved in the event ledger. Added route-wide response redaction/response-size tests and provider audit hard-link/permissive-mode tests. CI run #51986872293 for commit `d490bb0438af2aad50287affef451c596a4f927f` passed all required jobs, including the Ubuntu/Windows Node 20.19.0 and 22.12.0 matrix, docs/component drift, security/dependency audit, license inventory, architecture baseline, and `ci-pass`. The preview deployment has not been browser-verified.
- Sandbox-provider egress/consent remains blocked until the active profile has a real sandbox provider and separate consent owner. No duplicate EgressPolicy or AppCore/BudgetGate was created.
- Governed tool activity metadata is now implemented as a 100-record process-local metadata-only feed and passed CI #51989216996. Browser testing, keyboard/focus/reduced-motion checks, screen-reader verification, responsive/visual checks, live provider acceptance, and Vercel acceptance remain pending. No local development commands or tests were run under D-117.

---

## 2026-12-25 Harness UI roadmap and first implementation slice

- Added [WEB-UI-ROADMAP.md](WEB-UI-ROADMAP.md) with phased scope, dependencies, exit gates, and a verified implementation snapshot. The roadmap explicitly keeps secure API, setup, task/approval, session/memory, workspace, and release acceptance as separate gated phases.
- Updated `app/web/main.ts`: health endpoint reachability is no longer presented as service availability; health HTTP errors, invalid responses, timeouts, and unreachable API are distinguished; unknown routes render not-found; decorative Help/notification/workspace/profile/overflow controls and the fake task CTA were removed.
- Updated Vite scripts to pass `app/web` as the positional root. CI run #1762 showed `--root` is not a recognized Vite CLI option. The latest CI run also failed `npm audit` because Vite 8.3.6 is affected by GHSA-p4f5-76q4-ffq7 (critical). The dependency/lockfile upgrade is still open and must precede a clean CI claim.
- No local development commands or browser tests were run. Fresh CI is required for all source changes. No server/API, provider, task, approval, or workspace feature is claimed as implemented.

---

## 2026-12-01 PR #216 full CI verification

- CI #1673 (`46596679938`) passed all 10 mandatory jobs: Ubuntu/Windows Node 20.19.0 and 22.12.0, docs/component drift, dependency/security, license inventory, architecture benchmark, and `ci-pass`.
- The streaming enumeration path runs `find -P workspace` from the dedicated user's home directory, uses `%#m`, parses NUL-delimited metadata incrementally, and retains entry/output/file/byte quotas, secret-path rejection, hard-link rejection, and canonical sorting.
- Automated review threads for the root-path race, directory-size normalization, and mode formatting are resolved. No local commands or live Vercel test were run. GNU `find -printf` availability and SDK log NUL preservation remain final owner-authorized acceptance checks.

## 2026-12-01 PR #216 full-matrix verification restart

- CI #1648 exposed only a Windows Node 20.19.0 timeout in the SQLite budget-reservation worker test. The test file now allows 30 seconds per test and 60 seconds for hooks; this is test-only.
- The later run #1658 was cancelled during the matrix. Its single-job rerun passed Ubuntu Node 20, while the other matrix jobs remained cancelled. It is not full-CI evidence.
- Fresh full Ubuntu/Windows Node 20/22 CI is required. Live Vercel acceptance remains deferred.

## 2026-12-01 PR #216 Windows test follow-up

CI #1648 passed both Ubuntu Node versions, Windows Node 22, docs/security/license checks and the architecture benchmark. Windows Node 20 timed out the unrelated SQLite budget reservation worker test at 5 seconds; cleanup then saw the still-active worker's temp directory. The test file now has a 30-second test timeout and 60-second hook timeout. Fresh CI is pending.

## 2026-12-01 PR #216 review corrections

- Bound the enumeration command to the dedicated user's home directory: it now runs `find -P workspace` with `cwd: user.homeDir`, rather than making the mutable workspace directory the process cwd. A workspace-root symlink swap is therefore not followed as the starting point.
- Switched GNU find mode output to `%#m` and expanded parser coverage for one-to-four octal digits, including zero-padded and unpadded zero modes. Privileged modes remain rejected. Confirmed the parser already normalizes nonzero directory sizes to zero.
- Resolved all three automated review threads after verifying the code changes or existing correction. Fresh CI is pending; no local command or live Vercel test was run.

## 2026-12-01 PR #216 parser edge-case follow-up

- Hardened streaming find parsing for unsorted traversal: file-parent collisions are rejected regardless of whether the child or parent record arrives first.
- Accept native nonzero directory size from GNU find while returning directory sizeBytes as zero.
- Reject U+FFFD in decoded paths to avoid silent invalid-UTF-8 path substitution.
- Added regression tests. Latest full CI run is pending; no live Vercel command was run.

## 2026-12-01 PR #216 streaming enumeration

- Provider list now uses remote argv-only find with NUL-delimited metadata, parsed incrementally.
- Added link-count parsing and hard-link rejection; the parser accepts filesystem traversal order and the collector sorts the bounded entries.
- Added output-byte, entry, file-count, per-file and total-byte limits.
- Mock tests cover unsorted records, paths with spaces, hard links, entry overflow and list-capability gating.
- CI pending. No live Vercel command was run; GNU find -printf and NUL preservation through SDK logs remain final acceptance checks.

# Historical status log

## 2026-12-01 provider workspace enumeration review

- Found that provider-backed workspace metadata enumeration enforced `maxEntries` only after materializing and sorting the directory's names. PR #212 rejects an oversized listing immediately after `readdir()`, before secondary name-array allocation and per-entry metadata calls; its test verifies early rejection and normal snapshot cleanup.
- The Vercel SDK has already materialized the `readdir()` array, so SDK-internal allocation is not bounded. Paged/streaming listing remains a provider capability gap.
- Main already performs provider metadata enumeration with secret-path, symlink, special-file, case-collision, root-containment, and quota checks. PR #212 adds exact root/entry realpath identity, rejects hard-linked regular files unless `nlink === 1`, and rejects oversized directory listings before local sorting/traversal. The SDK's initial `readdir()` allocation remains unbounded. Actual byte transfer, no-follow byte reads/writes, hashes, conflict-safe apply, and live Vercel acceptance remain open. Provider-validated recovery/adoption exists through PRs #203-204; uncertain remote tag/snapshot reconciliation and cleanup when egress consent is revoked remain open. PR #212 source head `0a319bcccd034f3b49e343adb1196490e79a394e` passed all 10 mandatory jobs in run #46556923466. The latest docs/event-log head `93810ee9152cf76b33ad960e1f5f6864c13d25e8` passed all 10 mandatory jobs in run #46558661468. An earlier docs-sync run had one transient Ubuntu Node 22 5-second timeout, which passed on isolated retry without code changes. No live provider call was made.


> This file is a dated implementation history, not the active project status. Use [STATE.md](STATE.md) for verified current state and [ROADMAP.md](ROADMAP.md) for the active completion order.

## 2026-11-21 router host process boundary

- Moved CommandBackend and its process/hash helpers from src/bundles/router/backends.ts into scripts/router-command-backend.ts.
- scripts/eval-router.ts and the dedicated router tests import the evaluation-only adapter directly. The runtime router bundle no longer exports a host-executable backend.
- Added a regression test asserting CommandBackend is absent from the runtime router export surface.
- This does not close the full D-110/D-117 audit: the generic Subprocess service, local retrieval bundles, Crabbox source, other scripts, desktop paths, and downstream construction still need reachability review.
## 2026-11-21 persistent Vercel workspace session provider (PR #175)

- Added VercelWorkspaceSessionProvider alongside the one-shot Vercel adapter. It creates persistent Vercel sandboxes with deny-all networking, a dedicated unprivileged Linux user, hashed scope tags, and bounded snapshot retention.
- Remote create/get/snapshot/delete operations require project-matched egress consent and the exact vercel.com allowlist. Execution rechecks SQLite session ownership, capability scope/revocation, and the current lease fencing token.
- Commands use argv, a canonical workspace-relative working directory with realpath containment checks, a combined output-byte cap, registered-secret redaction, and bounded timeout/cancellation handling. Truncated output is suppressed entirely to avoid partial-secret disclosure.
- Sandbox.snapshot() must return status=created after initialization and every command. This captures the filesystem and stops the VM between calls, so guest processes do not survive while workspace files persist. Close confirms sandbox deletion and requests asynchronous orphan-snapshot deletion.
- Fake-client tests cover lifecycle, egress, scope-tag mismatch, capability path/revocation, stale fencing, output caps, timeout, secret redaction, and cleanup failure. Mandatory Ubuntu/Windows Node 20/22 PR CI passed.
- This is not live Vercel acceptance. Provider-validated recovery/adoption, restart recovery, byte transfer, secret/symlink-safe source enumeration, conflict-safe apply, and CLI registration remain open. COMMAND_TOOL remains disabled.

## Vercel workspace home boundary (PR #195)

- The SDK-created `harness` user's home directory must equal `/home/harness` exactly.
- The provider rechecks this value after sandbox reattachment before resolving the workspace root or command working directory.

## 2026-11-21 Vercel workspace snapshot lifetime bounds (PR #190)

- `snapshotExpirationMs` now has a hard maximum of seven days.
- Workspace creation rejects a TTL longer than the configured snapshot expiration, preventing a session record from outliving its durable provider snapshot.
- Added regression coverage for the hard ceiling and TTL mismatch; synchronized the Vercel component guide.


- `maxPendingOperations` now has a hard maximum of 4096, bounding queued semantic work even when callers override the default.
- `reindexBatchSize` now has a hard maximum of 1000, bounding each embedding/vector-upsert batch.
- Added configuration regression tests for values above both ceilings and synchronized component docs.

## 2026-11-21 bounded semantic sidecar metadata (PR #181)

- Rebuild writes only active semantic facts to the disposable index sidecar, preserving insertion order and source byte ranges, without first writing every historical row to a temporary file.
- Normal updates/deletions compact the sidecar when it exceeds max(64 KiB, active fact count × 256 bytes).
- The authoritative append-only semantic event log is never truncated or rewritten.
- Added tests for 1,200 replacements of one fact and for delete/reinsert ordering after a sidecar rebuild; both verify that history remains intact while sidecar size stays bounded.

## 2026-11-21 shared secret-path policy for workspace transfer (PR #179)

- Moved the existing model-facing secret-path matcher into src/architecture/secret-paths.ts and reused it from both tools-local and workspace transfer validation.
- Workspace transfer paths now reject .env variants, SSH/AWS credential paths, private keys/certificates, credential/service-account files, secrets manifests, and Harness/Git/dependency internals (.harness, .git, node_modules).
- Added manifest path regression cases. This is a local validation guard; provider-side enumeration must still reject symlinks and special files before producing a manifest.
## 2026-11-21 bounded retrieval-rank index preparation (PR #177)

- Added configurable and hard-capped limits for raw file paths, total source bytes, line count, per-file chunk count, total prepared chunks, and prepared UTF-8 chunk bytes.
- Chunk generation enforces count and byte budgets incrementally rather than building unbounded chunk arrays first.
- retrieval-rank rejects truncated ripgrep file listings and over-budget index batches before vector-store mutation. Excessive line counts are rejected before creating the line array; search skips files exceeding per-file chunk limits.
- Added regression tests for hard ceilings, source/list/chunk budgets, line-count rejection, and no vector-store open on preparation-limit failures.
- This bounds retrieval-rank preparation only. Semantic reindex metadata scans, other prepared chunk lists, and measured large-store/large-file memory remain open.

## 2026-11-21 shared secret-path policy for workspace transfer (PR #178)

- Moved the existing model-facing secret-path matcher into src/architecture/secret-paths.ts and reused it from both tools-local and workspace transfer validation.
- Workspace transfer paths now reject .env variants, SSH/AWS credential paths, private keys/certificates, credential/service-account files, secrets manifests, and Harness/Git/dependency internals (.harness, .git, node_modules).
- Added manifest path regression cases. This is a local validation guard; provider-side enumeration must still reject symlinks and special files before producing a manifest.

## 2026-11-16 shared budget enforcement integrated (PR #130)

- Main baseline: `0e2e38d5ea9e5b40d74422abccda4d9173c00b33`. PR #129 merged the SQLite budget reservation store after its initial Windows CI failure exposed concurrent read handles blocking atomic replacement. The fix makes existing-file readers share the cross-process lock; the full matrix passed on the corrected head.
- PR #130 wires shared SQLite reservations into `BudgetGate` and `LLMService`. The coding profile automatically uses `.harness/state.sqlite` per project when hard limits are configured. Shared session/day hard limits reserve before dispatch, settle actual usage, release unused capacity, and fail closed when the store is unavailable.
- Added two-service and two-profile tests that share one database and prove a second call cannot pass a session hard limit while the first call is in flight. Shared usage is available through `statusAsync(sessionId)`; synchronous status remains process-local.
- The legacy `budgets.statePath` cannot be combined with shared reservations yet. Rate-limit windows/concurrency permits and workspace leases are still not migrated. PR #130 CI is pending.
- No local commands were run; GitHub Actions is the test environment under D-117.

---

## 2026-11-16 SQLite budget reservation store started (PR #129)

- Main baseline: `5ebd1156c31c02b62e79f779becbb4ef7dd05dab`. PR #128's SQLite transaction/migration foundation merged; post-merge main CI run #852 passed all 10 jobs.
- PR #129 adds `SQLiteBudgetReservationStore` implementing the shared budget reservation contract: committed usage plus active reservation checks, hard-limit consistency, accepted/rejected idempotency, one-time actual-usage settlement, release, expiry, and bounded cleanup.
- Its independent-process test starts six workers against a hard limit of one and expects exactly one reservation to succeed. PR #129 CI is pending.
- This store is not yet integrated into `Budgets`, `BudgetGate`, or `LLMService`. Existing runtime budget enforcement remains process-local. Shared rate-limit windows, concurrency permits, and workspace leases remain open.
- No local commands were run; GitHub Actions is the test environment under D-117.

---

## 2026-11-16 SQLite shared-state foundation started (PR #128)

- Main baseline: `09ebc945ae27713f8c531bf99c243c484f6281d9`. PR #126's post-merge main CI run #847 passed all 10 jobs; PR #127 documentation reconciliation passed its full 10-job matrix and was merged.
- PR #128 adds `SQLiteDatabase` using sql.js WebAssembly, the existing cross-process file lock, atomic file replacement, and ordered/checksummed migrations. Tests cover read-only planning, migration application, stale plans, checksum drift, rollback, symlink refusal, and independent-process updates.
- This foundation reloads and exports the full database on each write, so it is intended only for bounded coordination metadata. Budget reservations, rate-limit windows/permits, and leases are not yet integrated. Phase 2 is not complete and the old process-local budget behavior remains.
- No local commands were run; PR CI is the test environment under D-117.

---

## 2026-11-16 Vercel output-cap cancellation merged (PR #126)

- PR #126 merged as `4fff23a5a1c3bf6444eeb5fbe898ecd57e843d06` on top of main `54a6619e728a2c84adb950c86ba5be7ba1cae888`.
- PR-head CI run #846 passed all 10 jobs, including Ubuntu/Windows Node 20.19.0/22.12.0 verification, docs/component drift, secrets/dependencies, license inventory, architecture baseline, and `ci-pass`. Post-merge main CI run #847 is pending.
- Vercel now requests one SIGTERM through `Command.kill()` when either stdout or stderr exceeds its independent output cap, then drains until the SDK iterator settles. Fake-client tests verify the request, not live remote termination or SDK-internal buffering.
- Live Vercel S4 acceptance remains open. `COMMAND_TOOL` remains disabled. Stale draft PR #123 was closed as superseded by #126.

---

## 2026-11-16 Vercel output-cap cancellation rebased (PR #126)

- Main baseline: `54a6619e728a2c84adb950c86ba5be7ba1cae888`; post-merge CI run #840 passed all 10 jobs, including all four Ubuntu/Windows Node 20.19.0/22.12.0 verification jobs and `ci-pass`.
- Replacement PR #126 is based on this main commit. It adds a single SIGTERM request through the Vercel SDK command `kill()` when either output stream exceeds its configured cap, fake-client regression coverage, and the benchmark fake method.
- PR #126 CI is pending. Main behavior is unchanged until merge. Fake-client tests do not prove live SDK buffering or remote process-tree termination; S4 remains open and `COMMAND_TOOL` remains disabled.
- Stale draft PR #123 is superseded by #126 and should not be merged.

---

## 2026-11-16 Markdown consolidation and current main status (baseline 46e12e63)

- PR #124 merged as `46e12e6343a76e34a910de447a82a8415644bae8`. It synchronized `STATE.md`, `status.md`, `ROADMAP.md`, `BUILD-PLAN.md`, and the audit checklist; removed superseded `docs/AUDIT-CLOSEOUT.md`; and corrected manifest/recurring-audit references.
- PR #124 CI run #837 (`43868270766`) passed all 10 jobs. Post-merge main CI run #838 (`43868684870`) also passed all 10 jobs, including Ubuntu/Windows Node 20.19.0/22.12.0, documentation drift, dependency/security checks, license inventory, architecture baseline, and `ci-pass`. The acceptance-gates job explicitly does not run live acceptance.
- Main has 72 Markdown files after the first cleanup. This follow-up removes two additional redundant summaries: the obsolete root Vercel patch-status file and the duplicate owner-decision summary. Their current content is covered by the Vercel component guide, `STATE.md`, `ROADMAP.md`, and append-only `decisions.md`.
- Main source `src/bundles/sandbox-vercel/index.ts` does not expose `Command.kill()` and continues draining logs after the output cap. Draft PR #123 proposes SIGTERM at the cap but is unmerged, based on an older main SHA, and has no verified CI result for its corrected head. Live SDK buffer and remote termination behavior remain unverified.

---

## 2026-11-16 current main status (baseline 083b8cc4)

- Current main: `083b8cc4be503dade5acd32fcb5b8eda48cc2a24`. Main CI run #835 (`43758536354`) completed successfully with 10/10 jobs. CI acceptance-gates status does not constitute live Vercel/model acceptance.
- PR #113 merged retrieval collection ownership checks, owner-aware collection resets, and safer per-file replacement ordering. PR #114 made `ci-pass` require every mandatory job to succeed and expanded `npm audit` to include development dependencies.
- PRs #115-117 bounded outstanding session-log appends, semantic-memory operations, and persistent episodic writes. Session-log queue entries are released after completion and its sequence cache is capped at 256 sessions.
- PR #118 disabled host-generated-code execution, host-backed retrieval smoke, and arbitrary host command execution under D-117. `AGENTS.md` now directs repository checks to GitHub Actions and does not direct agents to use the disabled host runner.
- PR #119 added incremental bounded serialization for plain object/array tool results, with character, node, and depth limits. It avoids invoking arbitrary custom serializers for unsupported objects.
- PR #120 reconciled the audit checklist, state, roadmap, and architecture documentation with merged main.
- PR #121 added `reindexBatchSize` (default 64) and performs semantic embedding/vector upserts in batches. CI run #43757666162 measured 2,000 facts, 32 embedding requests, and 32 vector upserts (31 x 64, one x 16). p50 reindex time was 193.104 ms; p50 observed RSS delta was 1,941,504 bytes, with a 67,715,072-byte maximum across three samples. The complete fact array is still loaded and reindex is not resumable.
- PR #122 synchronized audit state after #121. The current main baseline and successful run #835 supersede the earlier in-progress CI references in this status history.
- PR-head CI passed for #113 (`43632476855`), #114 (`43632866040`), #115 (`43754058474`), #116 (`43754660989`), #117 (`43755063045`), #118 (`43755514677`), and #119 (`43756237948`). PRs #120-122 are merged. Current main CI run #835 (`43758536354`) passed all 10 jobs.
- Vercel adapter output capture on main uses the SDK async logs iterator with bounded per-stream UTF-8 buffers. It still drains after reaching the cap; draft PR #123 proposes SIGTERM at the cap. Its corrected head has no verified CI result yet, and live SDK internal-buffer/remote termination behavior remains unverified. No live Vercel execution is claimed.
- Remaining architecture work: SQLite shared transactional state; task-scoped workspace lifecycle/transfer/result synchronization; indexed episodic duplicate lookup and full-history scan reduction; durable-history paging and searchable-memory quotas; bounded indexing for large files; semantic fact-array paging/checkpoints; cross-process reservations; and the incomplete file-by-file audit.
- D-110/D-117/D-118/D-119 remain binding. `COMMAND_TOOL` remains disabled.

---

## 2026-11-14 open-item closeout pass (main baseline 74ae26a)

- Implemented bounded Vercel output collection using the SDK detached-command logs async iterator. The adapter no longer calls stdout()/stderr() methods that collect full strings. It retains at most the configured byte limit per stream, does not split UTF-8 code points, and marks truncation.
- Added fake-client tests for independent stdout/stderr limits and UTF-8 boundaries. Focused provider suite: 14 passed.
- Reran the full Linux suite: 57 files passed, 2 skipped; 1,179 tests passed, 106 skipped.
- Reran typecheck/lint, docs generation/check (73 Markdown files), secret scan, production dependency audit (0 vulnerabilities), license inventory (272 entries), and diff whitespace check. All passed.
- Reran architecture baselines on Node 22.23.5 / Linux x64 / 2 vCPUs. Session append at 100k events p50 120.151 ms / p95 125.015 ms; episode duplicate check p50 329.936 ms / p95 348.579 ms; selective query p50 183.223 ms / p95 192.947 ms. Retrieval indexing: 1,740 chunks p50 548.634 ms / p95 617.717 ms. Semantic reindex: 2,000 facts with 64-item embedding batches. Output stream fake: 8m chars per stream p50 25.761 ms / p95 38.410 ms; retained output 100,038 bytes including marker.
- Cross-process SQLite reservation acceptance is NOT complete. There is no SQLite provider/runtime on this baseline. The existing independent-process benchmark is a negative control showing oversubscription (2/4/8 processes admit 2/4/8 reservations at hard limit 1).
- Task-scoped workspace acceptance is NOT complete. Only type contracts/design rules exist; lifecycle, capability enforcement, workspace transfer, result synchronization, and crash recovery are not implemented. COMMAND_TOOL remains disabled.
- Live Vercel acceptance is NOT run. No VERCEL_TOKEN / VERCEL_TEAM_ID / VERCEL_PROJECT_ID are present in this sandbox, and its network allow-list excludes Vercel hosts. No egress consent or allow-list changes were made.
- PR #106 head 305d2e5 passed CI run #784 on Ubuntu and Windows with Node 20.19.0 and 22.12.0. The run passed typecheck, lint, full tests, architecture benchmarks, docs/component drift, secrets/dependencies, license inventory, and ci-pass. The separate Vercel deployment status failed due its deployment rate limit; it is not a test failure.
- Performance baseline documentation was reconciled to main 74ae26a and current measurements. Full file-by-file audit remains open and was excluded from this pass.

## 2026-11-14 post-PR-100 audit continuation

- PR #100 merged to main as `41ca36359b6502c986fd41924cbc6b1d643b1077`.
- Post-merge CI run #761 passed all jobs, including `ci-pass`, typecheck, lint, full tests, docs/component drift, secrets/dependencies, license inventory, architecture benchmarks, and Ubuntu/Windows on Node 20.19.0 and 22.12.0.
- Current repository inventory: 352 tracked files; 214 files under `src/`, `test/`, and `scripts/`. The complete file-by-file and cross-folder audit is still in progress.
- Reconfirmed AUD-007 and AUD-008: session-log append and episodic duplicate/query paths still scan/load full histories.
- AUD-021 and AUD-035 are fixed in main and have regression coverage. Their older open statuses in the audit register are being corrected.
- AUD-048: session-log parent symlink redirection is fixed in PR #101; its prior head passed CI run #763.
- AUD-049: compaction ledger reads/writes were vulnerable to symlink redirection through a predictable temporary filename. The updated PR #101 adds no-follow reads, parent checks, random exclusive temp files, and three regression tests; fresh CI is pending.
- No live Vercel acceptance, cloud workspace transfer, or bounded SDK streaming is claimed. D-110/D-117/D-118 remain binding.

The next audit pass continues with retrieval, embeddings/vector storage, orchestration, policy, tools, CLI, scripts, tests, and cross-folder call paths.

---

## 2026-11-14 documentation consolidation baseline

This entry is the current session status. Earlier dated entries below are retained as historical records and must not be treated as current instructions where they conflict with the latest decisions.

- The documentation consolidation baseline was main commit `81d7bf837254b8526b60aa240d6a31923647a890`. The separate codebase audit remains in progress on PR #92.
- D-117 authorizes command execution only through an explicitly selected remote cloud sandbox. D-110 still permanently holds Docker/WSL/Crabbox S0 and prohibits host execution.
- D-118 selects Vercel Sandbox as the first cloud provider. Its adapter is implemented with fake-client tests, but no project workspace transfer, result synchronization, lifecycle audit, CLI/profile registration, or live end-to-end acceptance is complete. `COMMAND_TOOL` remains disabled.
- Audit branch CI run `43516548037` passed on commit `30401b9267fbf5e2578b752f61ba802a2e1dba1c`, including Windows/Ubuntu, typecheck, lint, tests, docs drift, secret scan, dependency audit, and license inventory. A scoped override pins nested Zod to 4.6.7. Later documentation-only audit commits are being rechecked; main is unchanged until PR #92 merges.
- S4 is open as cloud-only acceptance, not passed. S6 and S7 remain open/reconciliation-required. S0 is permanently held; S1 is deferred. S5 and distribution are out of scope.
- GitHub reports branch protection disabled. Owner action remains required to protect `main` and require `ci-pass`.

The ordered next actions are in [docs/BUILD-PLAN.md](BUILD-PLAN.md). The full scope and exit criteria are in [docs/ROADMAP.md](ROADMAP.md), and the single current state table is [docs/STATE.md](STATE.md).

---
 (PR #182)

- `maxPendingOperations` now has a hard maximum of 4096, bounding queued semantic work even when callers override the default.
- `reindexBatchSize` now has a hard maximum of 1000, bounding each embedding/vector-upsert batch.
- Added configuration regression tests for values above both ceilings and synchronized component docs.

## 2026-11-21 bounded semantic sidecar metadata (PR #181)

- Rebuild writes only active semantic facts to the disposable index sidecar, preserving insertion order and source byte ranges, without first writing every historical row to a temporary file.
- Normal updates/deletions compact the sidecar when it exceeds max(64 KiB, active fact count × 256 bytes).
- The authoritative append-only semantic event log is never truncated or rewritten.
- Added tests for 1,200 replacements of one fact and for delete/reinsert ordering after a sidecar rebuild; both verify that history remains intact while sidecar size stays bounded.

## 2026-11-21 shared secret-path policy for workspace transfer (PR #179)

- Moved the existing model-facing secret-path matcher into src/architecture/secret-paths.ts and reused it from both tools-local and workspace transfer validation.
- Workspace transfer paths now reject .env variants, SSH/AWS credential paths, private keys/certificates, credential/service-account files, secrets manifests, and Harness/Git/dependency internals (.harness, .git, node_modules).
- Added manifest path regression cases. This is a local validation guard; provider-side enumeration must still reject symlinks and special files before producing a manifest.
## 2026-11-21 bounded retrieval-rank index preparation (PR #177)

- Added configurable and hard-capped limits for raw file paths, total source bytes, line count, per-file chunk count, total prepared chunks, and prepared UTF-8 chunk bytes.
- Chunk generation enforces count and byte budgets incrementally rather than building unbounded chunk arrays first.
- retrieval-rank rejects truncated ripgrep file listings and over-budget index batches before vector-store mutation. Excessive line counts are rejected before creating the line array; search skips files exceeding per-file chunk limits.
- Added regression tests for hard ceilings, source/list/chunk budgets, line-count rejection, and no vector-store open on preparation-limit failures.
- This bounds retrieval-rank preparation only. Semantic reindex metadata scans, other prepared chunk lists, and measured large-store/large-file memory remain open.

## 2026-11-21 shared secret-path policy for workspace transfer (PR #178)

- Moved the existing model-facing secret-path matcher into src/architecture/secret-paths.ts and reused it from both tools-local and workspace transfer validation.
- Workspace transfer paths now reject .env variants, SSH/AWS credential paths, private keys/certificates, credential/service-account files, secrets manifests, and Harness/Git/dependency internals (.harness, .git, node_modules).
- Added manifest path regression cases. This is a local validation guard; provider-side enumeration must still reject symlinks and special files before producing a manifest.

## 2026-11-16 shared budget enforcement integrated (PR #130)

- Main baseline: `0e2e38d5ea9e5b40d74422abccda4d9173c00b33`. PR #129 merged the SQLite budget reservation store after its initial Windows CI failure exposed concurrent read handles blocking atomic replacement. The fix makes existing-file readers share the cross-process lock; the full matrix passed on the corrected head.
- PR #130 wires shared SQLite reservations into `BudgetGate` and `LLMService`. The coding profile automatically uses `.harness/state.sqlite` per project when hard limits are configured. Shared session/day hard limits reserve before dispatch, settle actual usage, release unused capacity, and fail closed when the store is unavailable.
- Added two-service and two-profile tests that share one database and prove a second call cannot pass a session hard limit while the first call is in flight. Shared usage is available through `statusAsync(sessionId)`; synchronous status remains process-local.
- The legacy `budgets.statePath` cannot be combined with shared reservations yet. Rate-limit windows/concurrency permits and workspace leases are still not migrated. PR #130 CI is pending.
- No local commands were run; GitHub Actions is the test environment under D-117.

---

## 2026-11-16 SQLite budget reservation store started (PR #129)

- Main baseline: `5ebd1156c31c02b62e79f779becbb4ef7dd05dab`. PR #128's SQLite transaction/migration foundation merged; post-merge main CI run #852 passed all 10 jobs.
- PR #129 adds `SQLiteBudgetReservationStore` implementing the shared budget reservation contract: committed usage plus active reservation checks, hard-limit consistency, accepted/rejected idempotency, one-time actual-usage settlement, release, expiry, and bounded cleanup.
- Its independent-process test starts six workers against a hard limit of one and expects exactly one reservation to succeed. PR #129 CI is pending.
- This store is not yet integrated into `Budgets`, `BudgetGate`, or `LLMService`. Existing runtime budget enforcement remains process-local. Shared rate-limit windows, concurrency permits, and workspace leases remain open.
- No local commands were run; GitHub Actions is the test environment under D-117.

---

## 2026-11-16 SQLite shared-state foundation started (PR #128)

- Main baseline: `09ebc945ae27713f8c531bf99c243c484f6281d9`. PR #126's post-merge main CI run #847 passed all 10 jobs; PR #127 documentation reconciliation passed its full 10-job matrix and was merged.
- PR #128 adds `SQLiteDatabase` using sql.js WebAssembly, the existing cross-process file lock, atomic file replacement, and ordered/checksummed migrations. Tests cover read-only planning, migration application, stale plans, checksum drift, rollback, symlink refusal, and independent-process updates.
- This foundation reloads and exports the full database on each write, so it is intended only for bounded coordination metadata. Budget reservations, rate-limit windows/permits, and leases are not yet integrated. Phase 2 is not complete and the old process-local budget behavior remains.
- No local commands were run; PR CI is the test environment under D-117.

---

## 2026-11-16 Vercel output-cap cancellation merged (PR #126)

- PR #126 merged as `4fff23a5a1c3bf6444eeb5fbe898ecd57e843d06` on top of main `54a6619e728a2c84adb950c86ba5be7ba1cae888`.
- PR-head CI run #846 passed all 10 jobs, including Ubuntu/Windows Node 20.19.0/22.12.0 verification, docs/component drift, secrets/dependencies, license inventory, architecture baseline, and `ci-pass`. Post-merge main CI run #847 is pending.
- Vercel now requests one SIGTERM through `Command.kill()` when either stdout or stderr exceeds its independent output cap, then drains until the SDK iterator settles. Fake-client tests verify the request, not live remote termination or SDK-internal buffering.
- Live Vercel S4 acceptance remains open. `COMMAND_TOOL` remains disabled. Stale draft PR #123 was closed as superseded by #126.

---

## 2026-11-16 Vercel output-cap cancellation rebased (PR #126)

- Main baseline: `54a6619e728a2c84adb950c86ba5be7ba1cae888`; post-merge CI run #840 passed all 10 jobs, including all four Ubuntu/Windows Node 20.19.0/22.12.0 verification jobs and `ci-pass`.
- Replacement PR #126 is based on this main commit. It adds a single SIGTERM request through the Vercel SDK command `kill()` when either output stream exceeds its configured cap, fake-client regression coverage, and the benchmark fake method.
- PR #126 CI is pending. Main behavior is unchanged until merge. Fake-client tests do not prove live SDK buffering or remote process-tree termination; S4 remains open and `COMMAND_TOOL` remains disabled.
- Stale draft PR #123 is superseded by #126 and should not be merged.

---

## 2026-11-16 Markdown consolidation and current main status (baseline 46e12e63)

- PR #124 merged as `46e12e6343a76e34a910de447a82a8415644bae8`. It synchronized `STATE.md`, `status.md`, `ROADMAP.md`, `BUILD-PLAN.md`, and the audit checklist; removed superseded `docs/AUDIT-CLOSEOUT.md`; and corrected manifest/recurring-audit references.
- PR #124 CI run #837 (`43868270766`) passed all 10 jobs. Post-merge main CI run #838 (`43868684870`) also passed all 10 jobs, including Ubuntu/Windows Node 20.19.0/22.12.0, documentation drift, dependency/security checks, license inventory, architecture baseline, and `ci-pass`. The acceptance-gates job explicitly does not run live acceptance.
- Main has 72 Markdown files after the first cleanup. This follow-up removes two additional redundant summaries: the obsolete root Vercel patch-status file and the duplicate owner-decision summary. Their current content is covered by the Vercel component guide, `STATE.md`, `ROADMAP.md`, and append-only `decisions.md`.
- Main source `src/bundles/sandbox-vercel/index.ts` does not expose `Command.kill()` and continues draining logs after the output cap. Draft PR #123 proposes SIGTERM at the cap but is unmerged, based on an older main SHA, and has no verified CI result for its corrected head. Live SDK buffer and remote termination behavior remain unverified.

---

## 2026-11-16 current main status (baseline 083b8cc4)

- Current main: `083b8cc4be503dade5acd32fcb5b8eda48cc2a24`. Main CI run #835 (`43758536354`) completed successfully with 10/10 jobs. CI acceptance-gates status does not constitute live Vercel/model acceptance.
- PR #113 merged retrieval collection ownership checks, owner-aware collection resets, and safer per-file replacement ordering. PR #114 made `ci-pass` require every mandatory job to succeed and expanded `npm audit` to include development dependencies.
- PRs #115-117 bounded outstanding session-log appends, semantic-memory operations, and persistent episodic writes. Session-log queue entries are released after completion and its sequence cache is capped at 256 sessions.
- PR #118 disabled host-generated-code execution, host-backed retrieval smoke, and arbitrary host command execution under D-117. `AGENTS.md` now directs repository checks to GitHub Actions and does not direct agents to use the disabled host runner.
- PR #119 added incremental bounded serialization for plain object/array tool results, with character, node, and depth limits. It avoids invoking arbitrary custom serializers for unsupported objects.
- PR #120 reconciled the audit checklist, state, roadmap, and architecture documentation with merged main.
- PR #121 added `reindexBatchSize` (default 64) and performs semantic embedding/vector upserts in batches. CI run #43757666162 measured 2,000 facts, 32 embedding requests, and 32 vector upserts (31 x 64, one x 16). p50 reindex time was 193.104 ms; p50 observed RSS delta was 1,941,504 bytes, with a 67,715,072-byte maximum across three samples. The complete fact array is still loaded and reindex is not resumable.
- PR #122 synchronized audit state after #121. The current main baseline and successful run #835 supersede the earlier in-progress CI references in this status history.
- PR-head CI passed for #113 (`43632476855`), #114 (`43632866040`), #115 (`43754058474`), #116 (`43754660989`), #117 (`43755063045`), #118 (`43755514677`), and #119 (`43756237948`). PRs #120-122 are merged. Current main CI run #835 (`43758536354`) passed all 10 jobs.
- Vercel adapter output capture on main uses the SDK async logs iterator with bounded per-stream UTF-8 buffers. It still drains after reaching the cap; draft PR #123 proposes SIGTERM at the cap. Its corrected head has no verified CI result yet, and live SDK internal-buffer/remote termination behavior remains unverified. No live Vercel execution is claimed.
- Remaining architecture work: SQLite shared transactional state; task-scoped workspace lifecycle/transfer/result synchronization; indexed episodic duplicate lookup and full-history scan reduction; durable-history paging and searchable-memory quotas; bounded indexing for large files; semantic fact-array paging/checkpoints; cross-process reservations; and the incomplete file-by-file audit.
- D-110/D-117/D-118/D-119 remain binding. `COMMAND_TOOL` remains disabled.

---

## 2026-11-14 open-item closeout pass (main baseline 74ae26a)

- Implemented bounded Vercel output collection using the SDK detached-command logs async iterator. The adapter no longer calls stdout()/stderr() methods that collect full strings. It retains at most the configured byte limit per stream, does not split UTF-8 code points, and marks truncation.
- Added fake-client tests for independent stdout/stderr limits and UTF-8 boundaries. Focused provider suite: 14 passed.
- Reran the full Linux suite: 57 files passed, 2 skipped; 1,179 tests passed, 106 skipped.
- Reran typecheck/lint, docs generation/check (73 Markdown files), secret scan, production dependency audit (0 vulnerabilities), license inventory (272 entries), and diff whitespace check. All passed.
- Reran architecture baselines on Node 22.23.5 / Linux x64 / 2 vCPUs. Session append at 100k events p50 120.151 ms / p95 125.015 ms; episode duplicate check p50 329.936 ms / p95 348.579 ms; selective query p50 183.223 ms / p95 192.947 ms. Retrieval indexing: 1,740 chunks p50 548.634 ms / p95 617.717 ms. Semantic reindex: 2,000 facts with 64-item embedding batches. Output stream fake: 8m chars per stream p50 25.761 ms / p95 38.410 ms; retained output 100,038 bytes including marker.
- Cross-process SQLite reservation acceptance is NOT complete. There is no SQLite provider/runtime on this baseline. The existing independent-process benchmark is a negative control showing oversubscription (2/4/8 processes admit 2/4/8 reservations at hard limit 1).
- Task-scoped workspace acceptance is NOT complete. Only type contracts/design rules exist; lifecycle, capability enforcement, workspace transfer, result synchronization, and crash recovery are not implemented. COMMAND_TOOL remains disabled.
- Live Vercel acceptance is NOT run. No VERCEL_TOKEN / VERCEL_TEAM_ID / VERCEL_PROJECT_ID are present in this sandbox, and its network allow-list excludes Vercel hosts. No egress consent or allow-list changes were made.
- PR #106 head 305d2e5 passed CI run #784 on Ubuntu and Windows with Node 20.19.0 and 22.12.0. The run passed typecheck, lint, full tests, architecture benchmarks, docs/component drift, secrets/dependencies, license inventory, and ci-pass. The separate Vercel deployment status failed due its deployment rate limit; it is not a test failure.
- Performance baseline documentation was reconciled to main 74ae26a and current measurements. Full file-by-file audit remains open and was excluded from this pass.

## 2026-11-14 post-PR-100 audit continuation

- PR #100 merged to main as `41ca36359b6502c986fd41924cbc6b1d643b1077`.
- Post-merge CI run #761 passed all jobs, including `ci-pass`, typecheck, lint, full tests, docs/component drift, secrets/dependencies, license inventory, architecture benchmarks, and Ubuntu/Windows on Node 20.19.0 and 22.12.0.
- Current repository inventory: 352 tracked files; 214 files under `src/`, `test/`, and `scripts/`. The complete file-by-file and cross-folder audit is still in progress.
- Reconfirmed AUD-007 and AUD-008: session-log append and episodic duplicate/query paths still scan/load full histories.
- AUD-021 and AUD-035 are fixed in main and have regression coverage. Their older open statuses in the audit register are being corrected.
- AUD-048: session-log parent symlink redirection is fixed in PR #101; its prior head passed CI run #763.
- AUD-049: compaction ledger reads/writes were vulnerable to symlink redirection through a predictable temporary filename. The updated PR #101 adds no-follow reads, parent checks, random exclusive temp files, and three regression tests; fresh CI is pending.
- No live Vercel acceptance, cloud workspace transfer, or bounded SDK streaming is claimed. D-110/D-117/D-118 remain binding.

The next audit pass continues with retrieval, embeddings/vector storage, orchestration, policy, tools, CLI, scripts, tests, and cross-folder call paths.

---

## 2026-11-14 documentation consolidation baseline

This entry is the current session status. Earlier dated entries below are retained as historical records and must not be treated as current instructions where they conflict with the latest decisions.

- The documentation consolidation baseline was main commit `81d7bf837254b8526b60aa240d6a31923647a890`. The separate codebase audit remains in progress on PR #92.
- D-117 authorizes command execution only through an explicitly selected remote cloud sandbox. D-110 still permanently holds Docker/WSL/Crabbox S0 and prohibits host execution.
- D-118 selects Vercel Sandbox as the first cloud provider. Its adapter is implemented with fake-client tests, but no project workspace transfer, result synchronization, lifecycle audit, CLI/profile registration, or live end-to-end acceptance is complete. `COMMAND_TOOL` remains disabled.
- Audit branch CI run `43516548037` passed on commit `30401b9267fbf5e2578b752f61ba802a2e1dba1c`, including Windows/Ubuntu, typecheck, lint, tests, docs drift, secret scan, dependency audit, and license inventory. A scoped override pins nested Zod to 4.6.7. Later documentation-only audit commits are being rechecked; main is unchanged until PR #92 merges.
- S4 is open as cloud-only acceptance, not passed. S6 and S7 remain open/reconciliation-required. S0 is permanently held; S1 is deferred. S5 and distribution are out of scope.
- GitHub reports branch protection disabled. Owner action remains required to protect `main` and require `ci-pass`.

The ordered next actions are in [docs/BUILD-PLAN.md](BUILD-PLAN.md). The full scope and exit criteria are in [docs/ROADMAP.md](ROADMAP.md), and the single current state table is [docs/STATE.md](STATE.md).

---


## 2026-12-26 UI Phase 5–6 implementation loop

- Working branch: `feat/ui-phases-5-6-memory-current`, based on latest draft PR #230 head `16e191c8be966658050823fd3645697189703e90`. PR #230 remains unmodified and unmerged. Earlier follow-on branches were superseded as the base advanced.
- Phase 6 partial implementation: bounded `GET /api/v1/memory/episodes` and `GET /api/v1/memory/compaction` routes; read-query parser bounds total query bytes, parameter count, key/value lengths, and duplicate keys. Episode responses cap at 40 records, include source session/event sequence references, and expose no unrestricted history read. UI uses 25-row cursor pages. `runUi` persists memory under `.harness/memory`.
- Added route tests and typed-client contract tests. Fresh GitHub Actions verification is pending.
- Phase 5 remains blocked on a general durable task store and policy-owned persistent approval inbox. Existing workspace rows are task-scoped workspace sessions, not task lifecycle records. PolicyGates pending approvals are currently process-local.
- Session browsing remains blocked: `JsonlStore.list()` materializes all IDs, file-backed `readRange()` scans from byte zero, and `SessionLog.fork()` reads the complete source session. No session API is exposed.
- Semantic search is not configured in the UI profile; compaction status is current-process automatic-only and is not durable history.
- Browser testing, keyboard/screen-reader verification, responsive/visual acceptance, live-provider testing, and Vercel acceptance remain pending by owner instruction. `COMMAND_TOOL` remains disabled.
- No local/host development commands or tests were run.


## 2026-12-26 CI correction — PR #233

The first PR #233 CI attempt failed in TypeScript before build/lint/tests. The compaction response parser lost `value.data` narrowing inside a callback, and the memory-route invalid-query fixtures inferred optional undefined fields. Both were corrected in commits `f46e7a4` and `ff5c5b8`. The API page ceiling was also reduced to 40 and text clipping changed to UTF-8 byte ceilings to respect the 256 KiB response budget. A fresh CI run is pending. The earlier run's successful dependency, license, and docs checks do not prove the corrected head.

## 2026-12-27 UI implementation update

Active follow-on branch: feat/ui-phase5-task-approval-api (open PR #234; based on the current memory/UI branch). No merge or deployment has been performed.

- Phase 5 implementation: durable SQLite task lifecycle, idempotency, cancellation/recovery, bounded execution timeline, persistent approvals, expiry, compare-and-set decisions, owner-scoped pending approvals with TTL expiry, approval inbox and history.
- Phase 6 implementation: indexed session catalog/events, bounded pagination, safe summaries, bounded resume/fork. Existing episodic memory UI remains; semantic search still needs configured embeddings.
- Phase 7 implementation: project metadata and fixed read-only retrieval tools; workspace lifecycle/lease/fence and snapshot metadata are read-only. Transfer/restore/conflict-safe apply remain blocked on provider acceptance.
- Phase 8 implementation: evaluation readiness only, with scorer access disabled until D-109 owner-label/provenance requirements pass; consolidated settings surface for provider, consent, budgets and diagnostics.
- Fresh full CI on the latest source head is pending. Do not use earlier CI runs to claim the new work passed.
- Browser/accessibility/responsive and Vercel acceptance remain pending until all implementation and CI work is complete, as requested. COMMAND_TOOL remains disabled.

## 2026-12-27 UI follow-up completion loop

- Extended the Memory page with supported filters for session ID, agent ID, task, outcome and date range. Cursor pagination and source session/event sequence provenance remain intact. Added typed API serialization coverage; existing memory-route tests cover query bounds and invalid filters.
- Updated Overview to report the implemented Projects and read-only Workspaces surfaces and removed stale messaging that sessions/workspaces were unavailable.
- Reconciled `docs/WEB-UI-ROADMAP.md` with current Phase 5–8 source implementation and explicitly retained blockers: workspace transfer/restore/conflict-safe apply, evaluation scoring and durable evaluation run history, semantic memory search without embeddings, and browser/accessibility/Vercel acceptance.
- PR #234 remains open and unmerged. Latest CI must pass on the latest head. The observed Vercel status was a build-rate-limit failure and is not accepted as deployment or browser evidence. No host commands were run.

## 2026-12-27 PR #234 review corrections

Resolved the six inline review findings with source/documentation changes: single-instance project UI lock before recovery; tracked task worker abort/drain before context teardown; per-session (1,000) and per-project (20,000) event-index retention with truncation boundary; polling preserves loaded task/session/approval pages; task/project text and evaluation label samples now disclose response clipping; and the local API operator guide describes the current routes. Added regression coverage for task worker tracking/truncation, session retention, evaluation sample bounds, project retrieval clipping and memory filters. PR #234 remains open/unmerged. Latest full CI is pending; Vercel reports a build-rate-limit failure and is not browser acceptance.

## 2026-12-27 shutdown and retention hardening

Task intake now closes before API teardown; in-flight task creation requests are drained before active workers are aborted and awaited. Session indexing is capped at 1,000 events per session, 20,000 events per project, and 5,000 catalog entries per project. When global retention removes every event for an old session, its empty catalog row is removed. The source JSONL log remains authoritative. Current-head CI remains pending.

## 2026-12-27 script.md execution ledger update

- UI-P5-TASK-APPROVAL: source implementation and focused regression coverage complete; current-head full CI pending.
- UI-P6-SESSION-INDEX: bounded catalog/event projection, persisted byte-offset recovery, source catch-up gating and fork limits implemented; current-head full CI pending.
- UI-P6-MEMORY-FILTERS: supported filters, provenance and pagination implemented; current-head full CI pending.
- UI-P7-PROJECTS: governed file listing/search and explicit response truncation implemented; current-head full CI pending.
- UI-P7-WORKSPACES: read-only lifecycle/snapshot metadata implemented; provider transfer/restore/apply blocked by D-118 acceptance requirements.
- UI-P8-EVALUATION: human-label/session readiness implemented; scorer output and durable run history remain unavailable/blocked by D-109 and current EvalRunner persistence capabilities.
- UI-P8-SETTINGS: read-only runtime/security overview and existing Setup mutations integrated; current-head full CI pending.
- UI-REVIEW-FIXES: single-instance UI ownership, task intake/drain, bounded session index, polling-page preservation, response truncation, and local API guide corrected. Six review threads resolved. CI pending.
- UI-BROWSER-ACCEPTANCE: deferred by explicit owner instruction until implementation and CI finish.
- UI-VERCEL-ACCEPTANCE: deferred until the final stage and owner egress authorization. The observed Vercel status is build-rate-limit failure, not acceptance.
- Structured docs/logs/events.jsonl updates were not run because the required scripts/events/log-event.mjs cannot be executed in the available authorized environment; no host command runner was used. This documentation limitation remains open for the next authorized remote execution workflow.


## 2026-12-29 Build-plan B3 review changes (in progress)

PR #242 implements C9-C11: separated and hash-bound large approval content; durable waiting_approval task lifecycle, paged approval review, pending-count badge and configurable timeout; and bounded per-task file-change diffs. Review corrections cover session-page DTO validation, approval-count validation, waiting-task session mapping, and secret-like path diff suppression.

A further approval-transparency review found that the UI's 2,000-character preview and API string clipping could permit approval without showing the full large snapshot. Added a process-owned bounded content route, UTF-8-safe chunk paging, redaction before chunking, client SHA-256 verification, and an approval guard that requires the full snapshot to be loaded. The 90 KB integration regression spans multiple content pages.

Latest PR-head CI verification is pending. Earlier runs #2594 and #2601 were cancelled and are not evidence. Vercel currently reports a build-rate-limit check failure. T1 browser acceptance remains deferred. No host commands or local tests were run; COMMAND_TOOL remains disabled.


## B3 review follow-up: complete approval snapshot visibility

The approval inbox now loads the complete redacted immutable input through the process-owned /api/v1/approvals/content route in bounded UTF-8-safe pages. The client verifies the reconstructed SHA-256 and does not enable approval until verification succeeds. The inbox SQL projection reads metadata and content hashes only; full content is fetched only for the selected live approval. Approval history is owner-scoped. Regression tests cover a 90 KB snapshot, metadata-only paging, history isolation, and malformed content cursors.

B3 is now built after PR-head CI run #2682 passed. Browser acceptance remains deferred. No local host commands or tests were run.


## Execution ledger — 2026-12-29

| Loop | Scope | Status | Evidence or gate |
| --- | --- | --- | --- |
| B3-C9 | Content-separated, hash-bound approval snapshots; metadata-only inbox/history; owner isolation | built | PR #242, CI run #2682 passed |
| B3-C10 | Durable waiting-approval lifecycle, cancellation/timeout, pagination and pending badge | built | PR #242, CI run #2682 passed |
| B3-C11 | Per-task file-change hashes and bounded full-diff loading with integrity verification | built | PR #242, CI run #2682 passed |
| T3 | Feature-by-feature acceptance | pending | Run after build phases; browser acceptance remains deferred |
| B4-M1–M5 | Model registry, routing, escalation, budgets and state | M1 in progress | D-121 approved by owner on 2026-12-29 in PR #243; M2-M5 pending |
| B5-M6–M8 | Provider setup, credentials, consent and UI | pending | Depends on B4 M1-M5; provider binding and project-host consent remain separate |
| D-121 | Multi-tier Small/Medium/Large orchestration | approved | Owner approved 2026-12-29; PR #243 mandatory CI passed on approved head; latest spec-status correction is under CI #2683 |
| Event log | Append review events via `scripts/events/log-event.mjs` | blocked | No authorized repository command runner; no host commands were run |
| Vercel | Deployment acceptance | blocked | Vercel check reports build-rate-limit failure; no deployment performed |

## 2026-12-29 Build-plan B4 model-pool core (superseded status snapshot)

This initial implementation snapshot is superseded by the 2026-12-30 B4 M1-M5 execution ledger at the top of this file. The current PR head and verification status are recorded there.

