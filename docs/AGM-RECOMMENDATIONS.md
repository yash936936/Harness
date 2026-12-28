# AGM recommendations

Checked against AGM `25d16b8` on 2026-12-28: 340 Python tests passed; UI tests not run. Copy into the AGM repo if accepted.

| Priority | Gap | Evidence | Suggestion |
|---|---|---|---|
| 1 | Default embedder is a character-trigram hash, so "vector" search is not semantic | `embed.py` | Do roadmap R2.1 before judging gate G1, or the graph-vs-vector result may mislead |
| 1 | No route to list memories or fetch one by id | route list; `GET /v1/memory` gives 405 | Paged list and get, same scope and quarantine rules |
| 1 | No export, backup or restore command for the database (only Obsidian notes export) | code search | `agm backup`, `agm restore`, plus a replay check |
| 2 | Retrieval takes `k` but no size budget | `RetrieveRequest` | Add `max_chars` or `max_tokens`, so hosts need not cut mid-item |
| 2 | Rate limit is per client address, so all local agents share one bucket | `api.py` middleware | Key by API-key identity |
| 2 | Async routes call the SQLite store directly, which can block the event loop | `api.py` | Measure under load, then use sync routes or a worker thread |
| 2 | Health says only ok | `/healthz` | Add version and capability list for adapters |
| 3 | History route filters quarantine with its own SQL, although safety rules belong in the core | `api.py` | Move the filter into `MemoryStore.history` |
| 3 | No batch write | route list | Bounded batch with per-item results |

**MCP:** I would not re-add it to AGM yet. D-042 removed it, REST already works, and Harness can use REST directly. Harness's MCP adapter is for other memory servers. Revisit when a host you care about cannot use REST or the CLI.

**Already on your AGM roadmap and still the most important:** your real-history cases (R2.2 to R2.4) and independent security review (R3.5).

---
**Next:** Return to [context.md](../context.md) before starting a new task.
