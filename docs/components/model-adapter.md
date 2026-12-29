# Component: model-adapter

> Area type: bundle. Location: `src/bundles/model-adapter/`. This guide describes the current implementation.

## Purpose

Provides a common language-model completion service over provider adapters. It normalizes requests and responses, exposes structured provider errors, and applies the egress policy before any remote request.

## Route (how control reaches it)

Profiles install the model-adapter service as `ctx.llm`. Providers such as Ollama and OpenAI-compatible endpoints are registered with the service. Agent-loop and other callers use `ctx.llm.complete()`; they do not call provider transports directly.

The optional `ModelPoolService` attaches one completion hook. If the pool is disabled, the request passes through to the ordinary provider path. If enabled, the hook selects a configured and consented tier entry, then invokes the direct provider path for that attempt. The hook is disposable with the Cordis service lifecycle.

## Config surface and invariants

- Provider registration identifies a default provider and optional fallbacks.
- Provider request timeouts and retry metadata are carried through structured errors.
- Remote providers require the egress dependency and per-project consent.
- API credentials remain in provider-private configuration and are not included in model-visible messages or session events.
- Budget and rate-limit helpers bound provider usage before dispatch. The coding profile enables a per-project SQLite reservation database when session/day hard budget limits are configured.
- Shared reservations cover session and UTC-day scopes with hard limits. They settle actual provider usage, release unused capacity, and fail closed if the shared database cannot be reached.
- Direct `LLMService` users can set `sharedBudget: { databasePath, projectId }`. `budgets.statePath` cannot be combined with shared reservations; legacy daily-state migration remains separate.
- Use `ctx.llm.budget.statusAsync(sessionId)` for refreshed cross-process session/day usage. The synchronous `status()` view is process-local.
- `ctx.llm.list(limit)` can cap provider inventory at 1 to 1,000 names, and `ctx.llm.has(name)` checks one binding without materializing the provider list.
- `ctx.llm.rateLimitStatus()` returns a bounded diagnostic snapshot of configured limits and this process's in-flight/pending requests. Local rolling-window usage is included for an in-memory limiter; shared-store window counts across processes are intentionally not represented.

## Known limits

- Provider compatibility does not guarantee identical model behavior or tool-call formats.
- Retryability is a transport/provider signal, not proof that retrying a task is safe.
- Live-provider acceptance is separate from unit tests and CI.
- Rate-limit windows and concurrency permits remain process-local unless a shared store is configured. The diagnostic snapshot never claims to include cross-process shared-store usage; shared SQLite budget reservations are separate.
- See D-022 and the current S7 status in `docs/status.md`.

<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/bundles/model-adapter/budget-gate.ts` | `DEFAULT_OUTPUT_TOKEN_RESERVE`, `SharedBudgetGateConfig`, `estimateRequestTokens`, `CallReservation`, `BudgetGate`, `BudgetExceededError` | **(no header comment)** |
| `src/bundles/model-adapter/index.ts` | `ModelAdapterConfig`, `LLMService`, `name`, `apply`, `OllamaProvider`, `recoverTextToolCalls`, `resolveBaseUrl`, `type OllamaConfig`, `OpenAICompatibleProvider`, `type OpenAICompatibleConfig`, `MockProvider`, `RateLimiter`, `type RateLimiterConfig`, `type RateLimiterStatus`, `BudgetGate`, `CallReservation`, `estimateRequestTokens`, `DEFAULT_OUTPUT_TOKEN_RESERVE` | **(no header comment)** |
| `src/bundles/model-adapter/providers/mock.ts` | `MockProvider` | **(no header comment)** |
| `src/bundles/model-adapter/providers/ollama.ts` | `OllamaConfig`, `resolveBaseUrl`, `OllamaProvider`, `recoverTextToolCalls` | **(no header comment)** |
| `src/bundles/model-adapter/providers/openai-compatible.ts` | `OpenAICompatibleConfig`, `OpenAICompatibleProvider` | **(no header comment)** |
| `src/bundles/model-adapter/rate-limiter.ts` | `RateLimiterConfig`, `RateLimiterStatus`, `RateLimiter` | **(no header comment)** |
| `src/bundles/model-adapter/types.ts` | `ContentBlock`, `Message`, `ToolSpec`, `ModelRoutingHints`, `CompletionRequest`, `ToolCall`, `StopReason`, `CompletionResponse`, `ProviderRequest`, `EgressInfo`, `LLMProvider`, `LLMErrorKind`, `LLMError` | Content blocks, shaped so native tool-use (Phase 1.5) needs no interface change. |

**Imports other areas:** `app-core`, `architecture`, `egress`

**Tests:** `test/model-adapter.test.ts`

<!-- END GENERATED -->

---
**Next:** Return to [`context.md`](../../context.md).
