# Spec: external memory (local REST or MCP)

Optional, off by default. Built-in episodic memory keeps working either way.

## Interface
```ts
interface ExternalMemory {
  health(signal?: AbortSignal): Promise<{ ok: boolean; detail?: string }>
  search(q: { query: string; k: number }, signal?: AbortSignal): Promise<{ items: MemoryHit[]; abstained: boolean }>
  write(item: { kind: 'episode'|'fact'|'procedure'; text: string; entity?: string; attribute?: string; value?: string; idempotencyKey: string }): Promise<{ status: string; id?: string }>
}
```
Two adapters: `agm-rest` (build first) and `mcp-http`.

## AGM REST contract (observed against AGM `25d16b8`)
- Auth: `X-API-Key`. Health: `GET /healthz` returns `{status, service}`.
- Write: `POST /v1/memory` with `{kind, text, entity?, attribute?, value?, idempotency_key}`. Status: added, superseded, noop, contested, quarantined.
- Search: `POST /v1/memory/retrieve` with `{query, k}`. Returns `items[]`, `abstain`, `notice`.
- Default limit 120 requests per 60 s per client address; 429 carries `Retry-After`.
- Create a key with `python -m agm connect --name harness --project <id>`. Never use the owner key: its writes are tagged `human_verified`.

## MCP
- Use Streamable HTTP on loopback with the official TypeScript client (`@modelcontextprotocol/client`; pin an exact version at least two weeks old). The current spec is 2026-07-28; support what the SDK negotiates.
- **stdio is out.** It launches a subprocess, which D-117 forbids on the host.
- The user maps which server tool is "search" and which is "write". Never expose every server tool to the model.

## Behaviour
| Topic | Rule |
|---|---|
| Endpoint | Loopback only in this version; no redirects |
| Consent | Separate record per endpoint: project text leaves Harness for another process |
| Redaction | Before every query and write |
| Recall | Before planning, `k=8`, at most 4,000 chars, fenced as untrusted; log `memory.recall` |
| Model tools | `memory_search` is read-only. `memory_write` is external-side-effect, so always approved |
| Automatic write | One episode summary per finished task, opt-in, idempotency key = task id |
| Search failure | Task continues with a visible warning; 3 s timeout |
| Write failure | Shown to the user; never reported as saved |

## Work items
| ID | Item |
|---|---|
| E1 | Interface, config, consent record |
| E2 | `agm-rest` adapter with bounded responses, timeout, 429 handling |
| E3 | Recall before planning |
| E4 | `memory_search` and `memory_write` tools through policy gates |
| E5 | Opt-in task summary write |
| E6 | `mcp-http` adapter and tool mapping |
| E7 | Settings UI: add, test, enable, remove; key never returned |
| E8 | Status line and recall list on the task page |

---
**Next:** Return to [context.md](../../context.md) before starting a new task.
