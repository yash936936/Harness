# Spec: multi-tier model orchestration and adaptive routing (proposed)

## Status and compatibility

This is the proposed replacement for the earlier failover-only D-121 design. It is not approved yet. The feature stays off by default. With routing disabled, Harness keeps its current configured model and behavior unchanged.

The router is an orchestration policy, not a provider-specific feature. Provider adapters remain interchangeable. Do not hard-code vendor names or parameter counts into tier selection.

## Capability tiers

| Tier | Intended work | Default policy |
|---|---|---|
| Small | Classification, extraction, short summaries, metadata, bounded routine tasks and configured daily jobs | Lowest-cost eligible model; narrow tool set |
| Medium | Normal coding tasks, feature implementation, code review, documentation, analysis and agent orchestration | Default tier for ordinary development |
| Large | Architecture, complex reasoning, difficult debugging, research synthesis, long-context work and explicit high-capability requests | Use only when task policy or user preference selects it |

A tier is a capability target. Each tier can contain multiple provider/model entries. The owner can pin a provider/model, set a maximum tier, or require local-only inference. An unavailable tier fails clearly; it must not silently exceed the user's maximum tier or consent.

## Task classification and routing

Classify each new task into routine, standard, complex, or sensitive before model execution. Initial routing must use deterministic rules and explicit user settings. It may consider task type, requested tools, context size, explicit priority, and known operation risk. Do not rely on model self-reported confidence as the only routing signal.

- routine routes to small unless the user pins another eligible tier.
- standard routes to medium.
- complex routes to large, or to the highest tier allowed by the user's maximum-tier setting.
- sensitive uses only providers and tiers explicitly allowed by policy. If no eligible route exists, stop and explain the constraint rather than selecting a new remote provider.

A user-selected model or tier takes precedence over automatic routing, subject to policy, provider availability, budget and consent. Record the selected tier and reason in the task audit metadata.

## Escalation and fallback are different

**Fallback** handles provider availability within the same tier. On retryable network, timeout, rate-limit or provider-server failure, try another eligible entry in the same tier, at most once per entry per request. Respect provider retry-after and bounded backoff. Authentication, payment, invalid-request, consent, configuration and budget failures do not trigger blind retries.

**Escalation** moves a task to a higher capability tier when deterministic orchestration signals show the current tier is insufficient, or the user explicitly requests it. Signals may include repeated invalid tool-call schemas, a configured number of unsuccessful repair cycles, context-window exhaustion, or a bounded progress/stall detector. Thresholds must be configurable and tested. Escalation is bounded by the task's maximum tier, budget and consent.

Switch only at safe orchestration boundaries. Preserve the task ID, session, approved tool-input snapshots, cancellation signal, and bounded prior context. Do not replay a completed tool call or side effect after switching models. A new model cannot inherit or widen permissions. Existing approvals remain bound to their exact immutable request; changed arguments require a new approval.

## Provider entries and state

An entry contains an opaque ID, label, provider, model, base URL, credential reference, tier, priority, enabled flag, optional per-minute/per-day limits, and explicit binding consent. Credentials remain in the credential store, never in config, logs, DTOs, or browser state.

Entry states are ready, cooling, exhausted, blocked, and disabled. Retryable transport/server failures cool down with bounded backoff. Quota failures remain exhausted until a provider reset time or manual reset. Authentication/payment failures are blocked until the user repairs and retests the entry. Consent/configuration failures skip the entry without contacting it.

Persist cooling/exhausted state in the project SQLite database. Use an injected clock for deterministic transition tests. Apply a per-entry rate limiter and bounded retry/wait policy.

## Security, budget and audit invariants

Every model attempt, including fallback and escalation, independently repeats:

- Project model-egress consent and provider-entry binding consent.
- Exact host allowlist validation and request redaction.
- Task/session/day budget reservation and per-entry rate limiting.
- Cancellation checks and bounded request/response handling.
- Audit events recording tier, provider entry ID, reason, outcome, latency and budget metadata, never credentials or raw sensitive prompt content.

A routing change must not weaken policy gates, hard denials, approval binding, tool allowlists, or audit logging. Model output and recalled context remain untrusted. Sandbox egress consent remains separate from model-provider egress consent.

A provider entry contains:
`{ id, label, provider, model, baseUrl, keyRef, tier, roles, priority, enabled, capabilities, perMinute?, perDay?, maxContextTokens?, maxOutputTokens?, maxTokensPerTask?, maxTokensPerDay?, maxCostUsdPerTask?, maxCostUsdPerDay?, inputCostUsdPerMillionTokens?, outputCostUsdPerMillionTokens?, bindingConsent }`. Rate limits are requests per minute/day; token and USD fields are hard per-entry budget ceilings.

Support user-configured, bounded jobs for routine work. Jobs start from an explicit schedule or event trigger, use the small tier by default, and have a task-specific budget, maximum duration, concurrency cap, cancellation, and a restricted tool allowlist. Provide a visible run history and failure state. Do not create an always-running model loop, poll indefinitely, or run jobs that the user has not configured. Each run is an ordinary auditable task and obeys the same provider consent and policy gates.

## Measurement and later optimization

Start with deterministic routing. Do not automatically learn routing preferences from unlabelled task outcomes. A later benchmark-based router requires a reproducible task set and owner-reviewed outcome labels. Track task success, tool-call validity, escalation frequency, latency, token/cost use, retries and human corrections. Compare tiers on equivalent workloads. Keep benchmark-driven model selection disabled until its evaluation method and minimum evidence are approved.

## Work items

| ID | Item | Done when |
|---|---|---|
| M1 | Tier and provider-entry types, config validation, feature flags and compatibility path | Routing off preserves the current single-model path; invalid tier/provider configuration fails closed |
| M2 | Deterministic task classifier and tier router | All task classes, explicit overrides, local-only and maximum-tier constraints have table-driven tests |
| M3 | Bounded escalation and same-tier fallback state machines | Each entry is attempted at most once per request; escalation occurs only at safe boundaries and never replays side effects |
| M4 | Per-entry rate limits, per-task/session/day budgets and audit events | Every attempt is independently gated and auditable without secrets or raw prompt leakage |
| M5 | Durable provider/tier state in project SQLite | Cooling/exhausted state survives restart; injected-clock transition tests pass |
| M6 | Credential migration, runtime provider registration, consent and host allowlists | Existing single-provider setup migrates safely; each remote entry requires separate binding and project consent |
| M7 | Provider/tier setup UI and policy controls | List/order/test entries; set default/max tier, local-only, per-entry consent and budgets; display warnings for shared provider accounts |
| M8 | Active route, escalation history and routine-job controls | Tasks show selected tier and switch reason; configured jobs are bounded, cancellable and auditable |

## Non-goals for the first implementation

- No autonomous self-modifying routing policy.
- No unbounded background polling or unconfigured recurring tasks.
- No cross-task side-effect replay, automatic retry of tool execution, or approval reuse for changed inputs.
- No automatic increase of provider rate limits through additional keys/accounts.
- No benchmark-trained routing until a separate evidence and evaluation gate is approved.
- No change to D-110, D-117, D-118, D-109, D-115 or the existing sandbox restrictions.

---
**Next:** Return to [context.md](../../context.md) before starting a new task.


### Durable state (M5)

When `persistence.databasePath` and `persistence.projectId` are configured, model-pool health and budgets use the canonical project SQLite database and migration ledger. The store persists provider state transitions and shares task/day token and USD-micros reservations across local processes. Reservations have a bounded TTL, are settled against actual usage (including input-token charges after dispatched failures), and are released when dispatch never occurs. Completed task scopes are cleared with `finishTask(taskId)`; cleanup refuses to remove active reservations. Without persistence configuration, the service remains process-local. No second database or migration ledger is created.
