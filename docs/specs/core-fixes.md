# Spec: core fixes

Source: audit of commit `b97c35c9`, 2026-12-28. "Reproduced" means observed by running; "read" means found in code.

| ID | Problem | Evidence | Change | Done when |
|---|---|---|---|---|
| C1 | Sanitizer drops keys matching token or credential, breaking budgets and doctor | reproduced | Redact an exact list of secret field names; keep `tokens`, `credentials.active` | Settings shows real limits and credential source |
| C2 | Memory page 500 on a fresh project | reproduced | Create the memory directory before locking | Empty state on a new project |
| C3 | Reload of Projects, Workspaces, Evaluation never fetches | read | One route-enter function used by load, navigation and back | Reload works on every route |
| C4 | New task keeps the old timeline; empty timeline never fills | read | Reset timeline when the selected task changes; poll from 0 when empty | Timeline matches the selected task |
| C5 | Polling wipes typed input; errors vanish at next poll | read | Keep form values across renders; clear errors only on the next user action | Typing survives a running task; errors stay |
| C6 | Cached API token fails after server restart | read | On a token 403, fetch a new token and retry once | UI recovers without reload |
| C7 | Agent has no list or search; Projects unavailable | reproduced | In-process list and text search, path-confined, secret paths excluded, bounded; no subprocess | Agent edits a file it was not told the path of |
| C8 | Continue and Fork carry no history; fork takes one task | read; 409 reproduced | Allow several tasks per session, one active at a time (schema migration). Pass prior prompts and results, bounded and fenced, to planner and agents | A follow-up "rename that function" works |
| C9 | Approval snapshot cap 32 KB, write cap 100,000 chars | reproduced | Store content separately, bind the approval to its SHA-256 | A 90 KB write can be approved |
| C10 | Inbox shows only 2,000 chars; 120 s timeout with no alert | read | Full paged diff; waiting-for-approval task status; nav badge; configurable timeout | Every byte is viewable before approval |
| C11 | No diff after a task | read | Record before and after for each write; show per-task diff | Result page lists changed files with diffs |
| C12 | Task list exceeds 256 KB response cap | reproduced | List returns short previews; detail pages the full result | 100 long Hindi tasks list correctly |
| C13 | Any local account can fetch the token by forging Origin | partly reproduced | Print a one-time secret at startup; exchange it for the session token | A request without the secret gets 403 |
| C14 | Unlimited concurrent tasks; no daily budget | read | Queue with default concurrency 1; default day limits | Second task shows queued |
| C15 | `confidence` schema tells the model to use the value the user requested | read | Describe it as the model's own estimate; a prompt cannot set it to bypass a hold | Description changed; decision recorded |

---
**Next:** Return to [context.md](../../context.md) before starting a new task.
