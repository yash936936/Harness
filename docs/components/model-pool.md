# Component: model-pool

> Area type: bundle. Location: `src/bundles/model-pool/`. This guide describes the current implementation.

## Purpose

Owns the tiered model registry, deterministic routing, provider health, bounded failover/escalation, token/USD accounting, and project-scoped provider setup status for Small, Medium and Large entries.

## Route (how control reaches it)

The coding profile installs `ModelPoolService` as `ctx.modelPool` after `ctx.llm`, `ctx.egress`, and `ctx.log`. The service attaches a completion hook to `ctx.llm.complete()`. When routing is disabled, requests pass directly to the configured provider unchanged. When enabled, the service selects a consented entry, reserves budgets, runs bounded attempts, records the active entry and switch time, and appends attempt events to SessionLog. `ModelPoolProviderSetupService` restores credentials and runtime bindings before API routes are exposed.

## Config surface and invariants

- The default is disabled: `enabled`, failover and escalation are all false, with no configured entries. The default tier is Medium, bounded by Small and Large unless the user narrows those bounds.
- Each entry has a unique ID, provider/model identity, tier, logical roles, capabilities, priority, enablement and an explicit public-host allowlist.
- `baseUrl` overrides must use HTTPS and match an allowlisted public host. Loopback, private and local hostnames are rejected.
- `provider: ollama` is rejected under D-117. Local inference needs a separate owner decision.
- Static configuration cannot grant provider binding consent. `bindingConsent` must remain false until the authenticated setup flow records consent.
- `keyRef` is a credential-store reference, never a key or bearer token. Credentials are not accepted in model-pool config.
- Unknown fields, duplicate IDs, unsupported roles/capabilities, invalid limits and non-viable failover/escalation settings are rejected at boot.
- Per-entry controls include requests per minute/day, concurrent and pending limits, context/output ceilings, token budgets and USD task/day ceilings.
- The registry supports at most 32 entries. Failover and escalation limits are bounded.

## Known limits

- M1 implements contracts, validation and profile registration. M2 implements the injected-clock state machine. M3 implements deterministic selection plus a bounded failover runner that tries each entry at most once and honors cancellation. M4 adds per-entry rate limiting, token/USD reservations and append-only session-log attempt records. M5 adds shared SQLite provider health and token/USD budget reservations.
- Provider credentials stay in CredentialStore; provider metadata stores only key references. Setup tests each provider before save and requires separate provider-binding, project-host and project-egress consent. Revocation unregisters the affected provider.
- Shared persistence is optional and uses the canonical per-project SQLite migration ledger. It restores provider health before the first execute call, shares task/day token and USD reservations across processes, and requires `finishTask(taskId)` after task completion. Without persistence configuration, counters remain process-local.
- No live provider request, local inference, browser acceptance or adaptive routing is enabled by this component.
- See D-121, D-117 and `docs/specs/model-pool.md`.

<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/bundles/model-pool/accounting.ts` | `ModelPoolUsage`, `ModelPoolExecuteOptions`, `ModelPoolExecutionContext`, `ModelPoolAccountingOptions`, `ModelPoolBudgetError`, `ModelPoolAuditError`, `ModelPoolBudgetLedger`, `ModelPoolAccounting` | Per-entry rate limits, token/USD reservations and append-only attempt audit. |
| `src/bundles/model-pool/attempt-runner.ts` | `ModelPoolProviderAttemptError`, `ModelPoolRoutingError`, `ModelPoolAttemptRunResult`, `ModelPoolAttemptRunnerOptions`, `ModelPoolAttemptRunner` | Executes model inference attempts with bounded, provider-aware failover. |
| `src/bundles/model-pool/config.ts` | `ModelPoolConfigError`, `DEFAULT_MODEL_POOL_CONFIG`, `validateModelPoolConfig` | Strict model-pool configuration validation with consent and local-inference safeguards. |
| `src/bundles/model-pool/index.ts` | `ModelPoolService`, `name`, `apply`, `DEFAULT_MODEL_POOL_CONFIG`, `ModelPoolConfigError`, `validateModelPoolConfig` | Disabled-by-default Cordis service exposing the validated model-pool registry. |
| `src/bundles/model-pool/persistence.ts` | `ModelPoolPersistenceOptions`, `ModelPoolBudgetReservationInput`, `ModelPoolStoredProviderEntry`, `ModelPoolPersistedSettings`, `ModelPoolBudgetSettlement`, `ModelPoolPersistenceError`, `ModelPoolPersistentBudgetError`, `ModelPoolBudgetReservation`, `ModelPoolSQLiteStore` | Shared SQLite persistence for provider health and model-pool budget reservations. |
| `src/bundles/model-pool/router.ts` | `ModelPoolRouter` | Deterministic, consent-aware model selection. It never performs provider I/O. |
| `src/bundles/model-pool/state.ts` | `ModelPoolStateError`, `ModelPoolClock`, `ModelPoolStateOptions`, `ModelPoolFailureDisposition`, `ModelPoolStateMachine` | Injected-clock provider health state machine for bounded model-pool retries. |
| `src/bundles/model-pool/types.ts` | `MODEL_POOL_TIERS`, `ModelPoolTier`, `MODEL_POOL_ROLES`, `ModelPoolRole`, `MODEL_POOL_CAPABILITIES`, `ModelPoolCapability`, `MODEL_POOL_TASK_CATEGORIES`, `ModelPoolTaskCategory`, `ModelPoolRisk`, `MODEL_POOL_DATA_CLASSES`, `ModelPoolDataClass`, `ModelPoolEntryConfig`, `ModelPoolPersistenceConfig`, `ModelPoolConfig`, `ModelRoutingInput`, `ModelRouteDecision`, `ModelPoolRoutingEnvironment`, `ModelPoolFailureKind`, `ModelPoolFailure`, `ModelPoolEntryHealth`, `ModelPoolAttempt` | Model-pool contracts for tiered model routing, specialization, and bounded attempts. |

**Imports other areas:** `app-core`, `model-adapter`

**Tests:** `test/model-pool-accounting.test.ts`, `test/model-pool-attempt-runner.test.ts`, `test/model-pool-config.test.ts`, `test/model-pool-persistence.test.ts`, `test/model-pool-router.test.ts`, `test/model-pool-setup.test.ts`, `test/model-pool-state.test.ts`

<!-- END GENERATED -->

---
**Next:** Return to [`context.md`](../../context.md).
