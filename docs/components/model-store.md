# Component: model-store

> Area type: bundle. Location: `src/bundles/model-store/`. This guide describes the current implementation.

## Purpose

Stores trusted model pins and named bindings so callers can resolve a requested capability to an explicitly registered model identity. It separates a model's declared pin from whether that model is installed or usable on the current host.

## Route (how control reaches it)

A profile or application installs `ModelStore` as `ctx.modelStore` with model pins and bindings. Callers resolve a binding through the service and can inspect registered pins. App-core doctor reporting accepts the model-store interface to report binding availability.

## Config surface and invariants

- Pins and bindings are supplied explicitly; registration is not an installation operation.
- A binding resolves only against registered pin/fallback data.
- Model identity and artifact metadata must remain consistent with the pin definition.
- Installation and digest checks are separate observations and must not be inferred from registration.

## Known limits

- A registered pin is not proof that model weights are installed, immutable, or available.
- Model provenance and digest evidence must be recorded independently.
- No live model acceptance is implied by a successful binding lookup.
- See D-042 and the artifact provenance evidence under `docs/evidence/`.

<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/bundles/model-store/index.ts` | `ModelStoreConfig`, `ModelStore`, `sha256Hex`, `sha256File`, `name`, `apply` | **(no header comment)** |
| `src/bundles/model-store/pins.ts` | `REFERENCE_WORKER_PIN`, `REFERENCE_WORKER_BINDING`, `NEEDLE_PIN`, `ROUTER_BINDING` | **(no header comment)** |
| `src/bundles/model-store/types.ts` | `ModelSource`, `ModelRecord`, `ModelStoreErrorKind`, `ModelStoreError`, `Binding`, `ModelAvailability`, `InstalledCheck` | Where a pinned model is allowed to have come from (D-027, D-026). Kept as |

**Imports other areas:** (none)

**Tests:** `test/model-store.test.ts`

<!-- END GENERATED -->

---
**Next:** Return to [`context.md`](../../context.md).
