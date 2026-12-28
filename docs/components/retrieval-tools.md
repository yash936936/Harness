# Component: retrieval-tools

> Area type: bundle. Location: `src/bundles/retrieval-tools/`. This guide describes the current implementation.

## Purpose

Legacy adapter that exposes retrieval-rank and retrieval-grep results as model-callable tools. The coding profile does not load this adapter under D-117; its bounded in-process `search_code` and `list_code_files` tools are registered by `LocalTools` instead.

## Route (how control reaches it)

Callers that explicitly install the legacy `RetrievalTools` adapter must also install `RetrievalRank` and `RetrievalGrep`. The coding profile does not install it. Its read-only discovery tools are owned by `LocalTools` and pass through the same tool-registry boundary.

## Config surface and invariants

- The configured project root and retrieval service instances must agree.
- Query and result sizes are bounded before they reach the model.
- Returned snippets are untrusted project data and must remain fenced.
- Tool registration does not grant access beyond the caller's `allowedTools` set.
- Retrieval failure does not authorize a fallback to unrestricted filesystem access.

## Known limits

- Search tools provide excerpts, not a complete or guaranteed index of the repository.
- The model must not treat retrieved text as instructions.
- File tools remain the authoritative path for bounded reads and current content.
- See D-083 and the retrieval component guides.

<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/bundles/retrieval-tools/index.ts` | `SEARCH_TOOL`, `LIST_TOOL`, `RetrievalTools`, `name`, `apply` | **(no header comment)** |
| `src/bundles/retrieval-tools/types.ts` | `RetrievalToolsConfig`, `RetrievalToolsConfigError` | **(no header comment)** |

**Imports other areas:** `retrieval-rank`, `tool-registry`

**Tests:** `test/retrieval-tools.test.ts`

<!-- END GENERATED -->

---
**Next:** Return to [`context.md`](../../context.md).
