# Spec: model pool (optional failover)

Off by default. With it off, behaviour is the same as today.

## What it can and cannot do
It keeps work going when one API is limited, out of quota or down. It does **not** raise a provider's limits. OpenRouter states that extra accounts or API keys do not affect rate limits ([limits](https://openrouter.ai/docs/limits)). Use entries from different providers, or a local Ollama as the last resort. Check each provider's terms before adding several keys or accounts.

## Entry
`{ id, label, provider, model, baseUrl, keyRef, priority, enabled, perMinute?, perDay?, bindingConsent }`
Keys live in the credential store under `keyRef`, never in config, logs or DTOs. Migrate today's single saved provider to the first entry.

## Entry states
| State | Enter on | Leave on |
|---|---|---|
| ready | start, test passed | any below |
| cooling | `rate_limit`, `server`, `network`, `timeout` | `retryAfterMs`, else backoff 5 s doubling to 5 min |
| exhausted | `quota` | provider reset time if known, else next 00:00 UTC, or manual reset |
| blocked | `auth`, `payment` | user fixes and retests |
| disabled | user | user |

`budget`, `invalid_request` and `config` stop the request with no switch: another entry will not help. `consent` skips the entry without contacting it. Confirm how each provider's 402 and 403 map before relying on `blocked`.

## Selection
1. Stay on the current entry until it fails (predictable behaviour and cost).
2. On failure take the next ready entry by priority, wrapping around.
3. Try each entry at most once per request. No endless loop.
4. If all are cooling and the earliest returns within `maxWaitMs` (default 60 s), wait for it, honouring cancel. Otherwise fail and say when the next entry is free.

## Where it sits
Inside `LLMService`: split `complete()` into a per-entry attempt and a pool loop. **Every attempt** repeats consent, host allowlist, redaction, budget reservation and `model.request` logging. Today one `RateLimiter` serves the whole service; give each entry its own. Log `model.failover {from, to, reason}`.

## Work items
| ID | Item | Done when |
|---|---|---|
| M1 | Entry type, config validation, `failover.enabled` | Off path unchanged |
| M2 | State machine with injected clock | All transitions in one table |
| M3 | Selection loop | Each entry tried at most once |
| M4 | Per-entry limiter, attempt logging, budget accounting | Each attempt visible in session log |
| M5 | Persist cooling and exhausted in project SQLite | Restart does not hammer an exhausted key |
| M6 | Several credentials, migration, runtime register and unregister, runtime host allowlist | Add or remove without restart |
| M7 | Setup UI: list, order, test, enable, consent per entry, same-account warning | |
| M8 | Show active entry, state and last switch on Tasks and Settings | |

## Open
Models differ. A switch mid-task can change tool-call quality, so M7's test must include one tool call.

---
**Next:** Return to [context.md](../../context.md) before starting a new task.
