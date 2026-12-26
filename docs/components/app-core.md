# Component: app-core

> Area type: bundle. Location: `src/bundles/app-core/`. This guide describes the current implementation.

## Purpose

Provides shared application setup services for budgets, credential storage, provider connection checks, consent-screen content, and a read-only doctor report. It gives terminal or future desktop clients a common place to use these operations.

## Route (how control reaches it)

A caller installs `AppCore` as `ctx.appCore` or imports its helper exports directly. The service constructs the configured budget and credential stores. The CLI wizard uses the connection-test, consent-screen, and doctor methods. The service is intentionally standalone and is not a hidden profile-wide policy switch.

## Config surface and invariants

- `budgets` configures request and token budgets.
- `credentials.store` can inject a store. Otherwise the service uses the keychain-first, file-fallback credential chain.
- The default credential file is under `.harness/credentials.json`.
- Consent is handled by the separate `egress` service and is passed into doctor reporting rather than inferred.
- Provider connection tests take an already constructed provider and return a structured result.

## Known limits

- Doctor is a read-only status report, not proof of successful sandbox or live-model acceptance.
- The default file credential fallback is not equivalent to an OS keychain.
- Model bindings are reported only when a model-store source is supplied.
- `SQLiteBudgetReservationStore` implements cross-process budget reservations. The coding profile supplies a per-project database and the model-call `BudgetGate` uses it for configured session/day hard limits.
- The SQLite reservation store requires one stable hard limit per project/subject/metric and bounded expiry. It aggregates settled usage and retains idempotency decisions only through the configured expiry/grace window. Legacy `budgets.statePath` cannot be combined with shared reservations.
- See D-025 and the current prototype status in `docs/status.md`.

<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/bundles/app-core/budgets.ts` | `BudgetScope`, `BudgetMetric`, `BudgetLimit`, `BudgetsConfig`, `ScopeStatus`, `BudgetStatus`, `BudgetExceededError`, `Reservation`, `SpendResult`, `BudgetStateError`, `Budgets`, `BUDGET_RESERVATION_MIGRATIONS`, `SQLiteRateLimitStoreOptions`, `SQLiteRateLimitStore`, `SQLiteBudgetReservationStoreOptions`, `BudgetReservationStoreError`, `SQLiteBudgetReservationStore`, `SQLiteLeaseStoreOptions`, `SQLiteLeaseStore` | **(no header comment)** |
| `src/bundles/app-core/consent-copy.ts` | `ProviderDataPolicyClaim`, `lookupProviderPolicy`, `ConsentScreenBindingSection`, `ConsentScreenData`, `buildConsentScreenData` | **(no header comment)** |
| `src/bundles/app-core/credentials.ts` | `CredentialStore`, `KeychainUnavailableError`, `KeychainCredentialStore`, `FileCredentialStoreConfig`, `FileCredentialStore`, `AutoCredentialStore` | **(no header comment)** |
| `src/bundles/app-core/doctor.ts` | `EgressStatusSource`, `ModelStoreSource`, `DoctorReport` | **(no header comment)** |
| `src/bundles/app-core/index.ts` | `AppCoreConfig`, `AppCore`, `name`, `apply` | **(no header comment)** |
| `src/bundles/app-core/provider-connection.ts` | `ModelListingResult`, `ProviderConnectionResult`, `TestConnectionOptions`, `defaultConnectionTimeoutMs` | **(no header comment)** |
| `src/bundles/app-core/workspace-runtime.ts` | `OpenWorkspaceInput`, `RecoverWorkspaceInput`, `WorkspaceRuntimeOptions`, `IssueWorkspaceCapabilityInput`, `SQLiteWorkspaceRuntimeOptions`, `createSQLiteWorkspaceRuntime`, `WorkspaceRuntime` | **(no header comment)** |
| `src/bundles/app-core/workspace-snapshots.ts` | `SQLiteWorkspaceSnapshotStoreOptions`, `SQLiteWorkspaceSnapshotStore` | **(no header comment)** |
| `src/bundles/app-core/workspace-transfer.ts` | `canonicalWorkspacePath`, `isWorkspaceTransferPathAllowed`, `WORKSPACE_TRANSFER_HARD_LIMITS`, `validateWorkspaceTransferLimits`, `workspaceManifestPayload`, `workspaceManifestSha256`, `validateWorkspaceSnapshotManifest` | **(no header comment)** |
| `src/bundles/app-core/workspaces.ts` | `SQLiteWorkspaceStoreOptions`, `SQLiteWorkspaceStore` | **(no header comment)** |

**Imports other areas:** `architecture`, `egress`, `model-adapter`, `model-store`, `sandbox`

**Tests:** (none matched by name)

<!-- END GENERATED -->

---
**Next:** Return to [`context.md`](../../context.md).
