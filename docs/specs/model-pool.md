# Spec: multi-tier model orchestration and adaptive routing

**Status:** Approved by the owner on 2026-12-29 under D-121. B4/B5 implementation may proceed. Orchestration remains disabled by default; this specification does not authorize live provider egress or local inference. Provider binding consent and project-host consent remain separate requirements.

## Goals

Harness owns a provider-neutral model registry and routing policy. It can use different model sizes and specializations for different workloads rather than sending every task to one model.

The router supports three capability tiers:

| Tier | Intended workload | Examples of work |
|---|---|---|
| Small | Frequent, bounded, low-risk routine work | Classification, metadata extraction, short summaries, queue triage, routine status checks |
| Medium | Normal daily development and agent work | Feature implementation, documentation, ordinary code review, data analysis, tool orchestration |
| Large | High-complexity or high-context work | Architecture, difficult debugging, research synthesis, complex coding and multi-step planning |

Tier is a capability and policy label, not a vendor name, fixed model ID, or guarantee of quality. A provider can expose several model IDs and models can be reassigned only through explicit configuration and a successful capability test. Do not hard-code availability or pricing for named vendors.

## Routing inputs and policy

Selection is deterministic in the first release. It considers:
- Task category and explicit user-selected role.
- Estimated complexity, context size, and required context window.
- Required capabilities, such as structured output or tool calling.
- Risk classification and whether the task requires human approval.
- Per-task and daily budget remaining, provider limits, and latency target.
- Data sensitivity, provider destination, project consent, and exact host allowlist.
- User's explicit model/tier override and configured maximum tier.

Use deterministic metadata and rules as the routing authority. A model may suggest a task category, but it cannot raise its own tier, change policy, grant tools, bypass approval, or authorize data egress. Unknown or contradictory routing inputs fail closed to a user-visible selection/error rather than silently choosing a less trusted destination.

Default policy:
1. Routine, bounded, low-risk tasks may use Small.
2. Standard development tasks use Medium.
3. Complex, high-context or explicitly research/architecture tasks use Large.
4. Sensitive or side-effecting actions continue through existing policy gates and human approvals; model tier never changes authorization.
5. If the selected tier lacks a required capability or context window, report the mismatch or select another explicitly consented entry in the same permitted tier.
6. Never automatically downgrade a task below its configured minimum tier or above the user's maximum tier.

## Specialization roles

Roles are logical workload profiles, not separate mandatory model instances:
- Planner: task decomposition and acceptance criteria.
- Researcher: source discovery and synthesis.
- Coder: code changes and debugging.
- Reviewer: independent review and validation.
- Executor: tool-call planning within existing tool permissions.
- Monitor: bounded task/queue status classification.
- Summarizer: session and task summaries.

A role maps to an eligible tier and one or more configured model entries. It does not create new tools or permissions. Reviewer independence is improved by selecting a different model/provider where configured, but model diversity is not proof of correctness.

## Continuous routine work

Routine background work is event-driven and queue-based. A small model is called only when a bounded job is due or an event arrives. Do not keep a model request, polling loop, or agent process alive when there is no work.

Each recurring job has an owner, schedule or trigger, input/output byte limits, concurrency limit, timeout, retry policy, retention rule, and budget ceiling. Missed jobs coalesce where safe; they do not create an unbounded backlog. Routine jobs cannot trigger external side effects, modify policy, approve requests, or invoke tools outside their assigned capability set.

## Escalation versus provider failover

These are separate state machines and audit events.

**Capability/quality escalation** moves the same logical task to a more capable tier when objective checks show the current attempt is insufficient. Checks may include schema validation, required-field validation, task acceptance criteria, diff inspection, deterministic tests, or explicit user feedback. Model self-reported confidence alone is never sufficient. If no objective evaluator exists, ask the user rather than claiming quality-based escalation.

**Provider failover** retries inference through another explicitly enabled and consented provider entry for a transient provider/transport failure. It does not change task tier or acceptance criteria.

Both paths are bounded. Each eligible entry is attempted at most once per request. Budget, policy, consent, invalid-input, authentication, and configuration failures do not trigger failover. Respect cancellation and retry-after. Do not retry a model response after a tool side effect has been dispatched unless the operation has an explicit idempotency key and replay-safe contract. Never replay an approval decision or an external side effect.

## Provider entry and credentials

A provider entry contains:
`{ id, label, provider, model, baseUrl, keyRef, tier, roles, priority, enabled, capabilities, perMinute?, perDay?, maxContextTokens?, maxOutputTokens?, maxTokensPerTask?, maxTokensPerDay?, maxCostUsdPerTask?, maxCostUsdPerDay?, inputCostUsdPerMillionTokens?, outputCostUsdPerMillionTokens?, bindingConsent }`. Rate limits are requests per minute/day; token and USD fields are hard per-entry budget ceilings.

Credentials remain in the credential store under `keyRef`; they never appear in configuration exports, logs, API DTOs, browser state, or model-visible prompts. A provider entry is unusable until it has passed a connection/capability test, has explicit binding consent, and the project has separately consented to the destination host. Consent is per entry/destination and is rechecked on every attempt.

The current D-117 cloud-inference boundary remains in force. Do not add automatic local-model selection or a local fallback. A future explicitly user-selected local inference mode requires a separate decision and security review.

## Budgets, fairness and health

Apply task, session, daily, provider and concurrency limits. Reserve budget before every inference attempt and settle actual usage after it. Failed attempts remain visible in accounting and audit. Do not silently exceed a hard limit to escalate or fail over.

Track per-entry latency, error class, retry-after, availability, token usage, cost when reliably reported, and task outcome. Track routing outcomes by tier and role. Keep bounded rolling windows and do not treat missing provider usage/cost fields as zero. Same-account entries must be identified where provider metadata makes that reliable; warn that multiple keys/accounts do not necessarily increase provider limits.

## Persistence and audit

Persist model registry metadata, enabled/consent state, cooldown/exhaustion state, bounded health metrics, and routing policy version in the existing per-project SQLite migration ledger. Do not persist credentials in SQLite. Writes are transactional and scoped to the project. Restart must preserve cooldowns and exhausted state; uncertain state fails closed.

Record bounded events for route selection, escalation, provider attempt, failover, budget refusal, cancellation, and final outcome. Events include task/request correlation, tier/role, provider entry ID, reason code, and timestamps, but never prompts, raw inputs, credentials, or full model outputs. Existing session redaction and append-only audit rules apply.

## User controls

The UI should provide:
- Automatic routing on/off.
- Preferred tier and role mappings.
- Explicit model/tier override per task.
- Maximum tier and hard per-task/daily budgets.
- Per-entry enable/disable, ordering, capability test, binding consent, and project-host consent.
- Local-only mode is not part of this decision.
- Current selected tier/model, routing reason, escalation/failover history, and last health state.
- A clear control to pause recurring background jobs.

No silent provider addition, automatic consent, or hidden tier changes.

## Security and correctness invariants

- The router does not grant capabilities. Tool permissions, policy gates, hard denials, immutable approval snapshots, and human decisions remain independent.
- Model-provider egress consent is separate from sandbox-provider egress consent.
- Each attempt repeats destination consent, host allowlisting, redaction, budget reservation, rate limiting, and audit logging.
- User-selected minimum/maximum tier and provider allowlists are enforced server-side.
- Untrusted task text, retrieved content and model output cannot modify routing policy.
- Cancel stops waiting, retries, and future attempts. In-flight provider cancellation is best-effort and must be reported accurately.
- No host subprocess, local execution fallback, or automatic local model selection is introduced.
- Existing single-provider behavior remains unchanged while orchestration is disabled.

## Work items

| ID | Item | Done when |
|---|---|---|
| M1 | Provider-neutral entry, tier, role and capability types; strict config validation; disabled-by-default migration | Invalid, duplicate, unknown and unsafe fields rejected; disabled path unchanged |
| M2 | Deterministic router and policy explanation | Table-driven routing tests cover task, risk, context, capability, budget and override boundaries |
| M3 | Separate bounded escalation and provider-failover state machines | No duplicate attempts or side-effect replay; cancellation and terminal errors are correct |
| M4 | Per-entry limiter, budget reservation, health metrics and redacted attempt audit | Every attempt is accounted for and visible without secrets or prompts |
| M5 | Project SQLite persistence for registry metadata, policy version, cooldown/exhaustion and bounded metrics | Restart, concurrent process and migration tests pass |
| M6 | Multiple credential references, migration from the current single provider, runtime register/unregister and per-entry host allowlist | No credential leakage; add/remove and revocation take effect safely |
| M7 | Setup UI for tiers, roles, ordering, test, enablement, budgets and separate consent | Every mutation is authenticated and validated server-side; no automatic consent |
| M8 | Task/Settings routing visibility and recurring-job controls | Shows selected tier/model, reason, health, escalations, failovers and pause state |

**M8 boundary:** Routing status now reports selected tier/model, deterministic selection reason, provider health, failover/escalation counters, last switch and pause state. Durable recurring-job scheduling and per-job pause/resume controls are not implemented because the repository has no recurring-job queue; keep this acceptance item open for a later scheduler batch.

## Verification stages

- T4 tests disabled-path compatibility, routing boundaries, per-entry limits, provider 429/5xx/timeout, authentication and budget refusal, missing consent, cancellation, restart persistence, side-effect replay prevention, and credential/log/DTO exclusion.
- Add deterministic evaluator tests for escalation; do not claim adaptive quality routing until objective signals exist.
- Test recurring job queue bounds, coalescing, cancellation, idle behavior, and budget enforcement.
- Live provider tests remain owner acceptance and require explicit provider credentials and destination consent.

---
**Next:** Return to [context.md](../../context.md) before starting a new task.


### Durable state (M5)

When `persistence.databasePath` and `persistence.projectId` are configured, model-pool health and budgets use the canonical project SQLite database and migration ledger. The store persists provider state transitions and shares task/day token and USD-micros reservations across local processes. Reservations have a bounded TTL, are settled against actual usage (including input-token charges after dispatched failures), and are released when dispatch never occurs. Completed task scopes are cleared with `finishTask(taskId)`; cleanup refuses to remove active reservations. Without persistence configuration, the service remains process-local. No second database or migration ledger is created.
