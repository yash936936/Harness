## D-122 — External memory over loopback REST and MCP HTTP — 2026-12-28 (PROPOSED)

Optional, off by default. AGM REST first, then MCP Streamable HTTP. No stdio transport (D-117). Separate consent per endpoint; recalled text is untrusted. Spec: `docs/specs/external-memory.md`.

## D-121 — Optional model pool with failover — 2026-12-28 (PROPOSED)

Off by default. Consent, allowlist, budget and audit apply to every attempt. Each entry is tried at most once per request. Spec: `docs/specs/model-pool.md`.

## D-120 — Build first, then test feature by feature — 2026-12-28

**Owner direction.** Finish the missing features, then test them one at a time. For these batches this replaces the "regression test first" step in `AGENTS.md`. It does not relax anything else: existing typecheck, lint and tests stay required, nothing merges red, and nothing is called tested before `docs/TEST-PLAN.md` passes it. Audit recommendation, not adopted as a requirement: add one end-to-end smoke test after B1.

## D-119 — Architecture decisions for shared state, memory, and task workspaces — 2026-11-14

**Approved architecture decisions:**

1. **Shared state: SQLite.** Use SQLite as the first transactional coordination backend for cross-process budgets, rate limits, reservations, leases, and related metadata. Keep a storage interface so another backend can be added later. SQLite must use a supported local filesystem; do not claim multi-machine shared-state support or use arbitrary network filesystems.
2. **Sandbox workspace API: capability-based sessions.** Add task-scoped workspace sessions and narrowly scoped capabilities alongside the existing one-shot sandbox API. Preserve existing provider contracts. Capabilities bind to task, session, allowed operations, filesystem scope, expiry, and revocation. Workspace transfer and result synchronization must be validated and fail closed.
3. **Memory retention: hybrid.** Keep durable append-only history separate from bounded searchable memory. Durable history remains the source of truth subject to an explicit retention/deletion policy. Searchable facts, episodes, summaries, and vector indexes are bounded, paginated, and rebuildable.
4. **Backward compatibility: preserve.** Preserve public APIs, existing provider implementations, persisted formats, and caller-visible behavior where possible. Introduce adapters and migrate internals incrementally. Do not use dual writes without a defined reconciliation protocol.

**Approved deployment and operating-policy decisions:**

1. **Deployment topology:** support multiple Harness processes on one machine using a supported local filesystem. Multi-machine shared-state operation is out of scope until separately designed and approved. Arbitrary network filesystems are unsupported.
2. **Database ownership:** use one SQLite database per project. Do not use a shared cross-project database in this implementation.
3. **Durable-history retention:** retain durable history indefinitely by default. Do not automatically delete it. Any retention period, deletion workflow, or user-requested deletion behavior requires a separately specified and approved policy.
4. **Workspace crash recovery:** another process may resume a crashed workspace only after the prior lease has expired, ownership is explicitly acquired, and the provider validates recoverability. If any condition cannot be established, create a fresh workspace. Never assume that lease expiry alone proves safe recovery.

These four policy choices are approved and binding for the initial implementation. Changing them requires a new decision record and migration review.

**Migration order:** architecture contracts; SQLite foundation and transactional budget/rate-limit coordination; memory append/query/index/retention improvements; capability-based workspace sessions and leases; streaming output limits; cross-subsystem failure and compatibility testing.

**Acceptance:** Multi-process tests must use independent processes. Workspace tests must cover cross-task isolation, least privilege, revocation, path escape, interrupted transfer, cancellation, and cleanup. Memory tests must prove bounded reads, writes, and reindexing. Existing API and provider contract tests must continue to pass.

**Scope boundary:** This decision does not authorize enabling `run_command` in the coding profile. D-110, D-117, and D-118 remain in force. No Docker, WSL, Crabbox, host command fallback, or live sandbox acceptance is authorized by this architecture decision.

**Contract specification:** [architecture-contracts.md](architecture-contracts.md); type definitions: `src/architecture/contracts.ts`.

**Affects:** `docs/STATE.md`, `docs/ROADMAP.md`, `docs/CODEBASE-AUDIT-CHECKLIST.md`, storage, memory, sandbox, and profile architecture.

## D-118 — Vercel Sandbox selected as first cloud provider — 2026-11-13

**Decision:** Use Vercel Sandbox as the first provider for the cloud-only command execution direction approved by D-117. Keep the Harness provider interface provider-neutral.

**Required boundary:** Use non-persistent sandboxes, deny-all sandbox network policy by default, argv-only command invocation, bounded resources/time/output, and confirmed cleanup. The sandbox provider requires its own project consent and exact host allowlist, separate from model-provider consent.

**Not authorized by this selection:** Do not enable the governed CLI command tool yet. The current adapter starts an empty sandbox and does not transfer the project workspace or synchronize remote changes. Keep `COMMAND_TOOL` filtered until secret-safe workspace transfer, conflict-safe result synchronization, provider lifecycle audit, and policy integration are implemented and tested.

**Acceptance:** Fake-client tests are not live provider acceptance. S4 remains open until an owner-run project workflow proves snapshot transfer, governed command execution, safe result collection, secret exclusion, and verified cleanup.

**Affects:** `docs/STATE.md`, `docs/ROADMAP.md`, `docs/BUILD-PLAN.md`, `docs/components/sandbox-vercel.md`. No claim of live Vercel acceptance is made.

## D-117 — Cloud-only command execution and cloud model testing — 2026-11-13

**Decision:** Authorize full development command execution only inside an explicitly selected remote cloud sandbox. Cloud-hosted model inference is the target for model-driven testing. No host command execution, local subprocess fallback, or automatic local sandbox selection is permitted.

**Command scope:** Project inspection/search, dependency installation, builds, tests, and approved Git operations. All operations remain subject to existing policy gates, risk classification, immutable approval snapshots, hard denials, argv-only invocation, resource/time/output limits, and verified lease cleanup.

**Independent data destinations:** Model-provider egress and sandbox-provider egress are separate. Each requires explicit project consent and host allowlisting. Sandbox network access is disabled by default and requires a separate explicit policy for any permitted registry access. Do not transfer host credentials, model API keys, SSH agents, or credential stores into the sandbox.

**Supersedes:** D-116 D1 and D2 only where they prohibit cloud command execution or cloud-hosted model testing. D-116 D3 and D-109 remain unchanged. D-110 remains unchanged for Docker/WSL/Crabbox and host execution; S0 stays PERMANENT-HOLD and S1 stays deferred. S4 is reopened only as a cloud-only acceptance plan and is not passed. D-115 remains unchanged.

**Affects:** `docs/STATE.md`, `docs/ROADMAP.md`, `docs/BUILD-PLAN.md`, `docs/architecture.md`, and current CLI/provider guides. This decision authorizes implementation, not an assertion that it is complete.



## D-121 revision proposal: Multi-tier model orchestration and adaptive routing (PROPOSED)

This revision replaces the earlier D-121 failover-only proposal if accepted. It is not approval to enable routing or provider egress. Keep the feature off by default and preserve current single-model behavior until the owner explicitly enables it.

- Define small, medium, and large capability tiers. Use small models for bounded routine work, medium models for ordinary development and orchestration, and large models for complex reasoning, architecture, research, difficult debugging, and explicit high-capability requests. Tier labels describe capability and policy, not fixed parameter counts or vendor names.
- Route by task class and explicit user preference. Deterministic rules are the initial router; benchmark-driven optimization is a later, separately validated improvement. Model self-reported confidence alone must never trigger a safety-sensitive route or approval.
- Allow bounded escalation from small to medium or large when deterministic signals show the current tier is insufficient. Keep provider failover within a tier separate from capability escalation between tiers.
- Preserve task/session identity, bounded context, tool history, budget reservations, cancellation, and audit continuity across model changes. Switch only at safe orchestration boundaries. Never replay a completed side effect because a model changed.
- Every provider attempt repeats project consent, per-entry binding consent, host allowlisting, redaction, budget reservation, rate limiting, and audit logging. A tier change never widens tool permissions or changes approval requirements.
- Support user-configured daily routine jobs through bounded, event- or schedule-triggered runs with explicit budgets, concurrency limits, cancellation, and allowlisted tools. Do not use unbounded idle polling or autonomous recurring work without user configuration.
- Treat sensitive tasks conservatively: use only explicitly permitted providers and tiers; do not silently send project data to a new provider. Local-only and maximum-tier controls must be enforceable by the router.
- Keep provider credentials in the credential store. Never expose keys in config DTOs, logs, task history, or browser state.

Specification: docs/specs/model-pool.md. B4/B5 implementation remains blocked until this revision is explicitly accepted.
