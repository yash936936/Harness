## D-123 — Tagged source release of the local prototype — 2026-12-31

The owner asked to release a working prototype and keep developing it. This amends D-115 only to allow a tagged GitHub source release (v0.1.0). npm packages, hosted distribution and model weights stay out of scope. D-110, D-117 and D-118 are unchanged.

## D-122 — External memory over loopback REST and MCP HTTP — 2026-12-28 (APPROVED)

**Status: APPROVED by the owner on 2026-12-30.** Implementation of B6/B7 may proceed under this decision. Keep external memory optional and off by default. Use loopback-only endpoints, separate per-endpoint consent, AGM REST first, MCP Streamable HTTP second, and no MCP stdio. Retrieved content remains untrusted. All memory writes require per-write owner approval. Optional task-summary writes are disabled by default, use the task ID as an idempotency key, require separate explicit opt-in, and still require per-write owner approval.

Optional, off by default. AGM REST first, then MCP Streamable HTTP. No stdio transport (D-117). Separate consent per endpoint; recalled text is untrusted. Spec: `docs/specs/external-memory.md`.

## D-121 — Multi-tier model orchestration and adaptive routing — 2026-12-29 (APPROVED)

**Status: APPROVED by the owner on 2026-12-29.** B4/B5 implementation may proceed. Orchestration remains disabled by default and the existing single-provider path remains unchanged until implementation, tests, and separate provider consent are complete.

Harness would own a provider-neutral registry and deterministic router for Small, Medium and Large capability tiers, plus logical roles (Planner, Researcher, Coder, Reviewer, Executor, Monitor and Summarizer). Small models handle bounded routine/background jobs; Medium models handle ordinary daily development; Large models handle complex, high-context reasoning and research. Tier labels describe tested capabilities, not vendors or fixed model names.

Routing considers task category, complexity, context size, required capabilities, risk, budget, latency, data sensitivity, explicit user overrides and provider consent. Deterministic rules remain authoritative. A model may suggest classification but cannot raise its own tier, grant tools, change policy, or authorize egress. Tool permissions, hard denials, immutable approval snapshots and human decisions remain independent of model tier.

Provider failover and capability/quality escalation are separate bounded state machines. Failover handles eligible transient inference/provider failures only. Escalation requires objective validation signals; self-reported model confidence alone is insufficient. Neither path retries after a dispatched side effect unless the operation has an explicit idempotent replay contract. Every attempt repeats per-entry consent, host allowlisting, redaction, rate limiting, budget reservation and audit logging. Each entry is attempted at most once per request; cancellation and hard budget limits are respected.

Routine work is event-driven and queue-based, with bounded backlog, concurrency, input/output, retries, retention and budgets. No always-on model polling. Provider credentials remain in the credential store and never enter SQLite, logs, DTOs or browser state. Registry metadata, policy version, cooldown/exhaustion and bounded health metrics use the existing per-project SQLite migration ledger.

D-117 remains binding: no automatic local-model selection or local fallback. Local inference is outside this proposal and requires a separate owner decision. Model-provider egress consent remains separate from sandbox-provider egress consent. See `docs/specs/model-pool.md` for routing, roles, safety invariants, work items M1-M8 and T4 acceptance.

Owner action: approved 2026-12-29. B4/B5 implementation may proceed under this decision. This approval does not authorize live provider egress or local inference; provider/project consent remains separate and D-117's local-inference restriction remains binding.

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
