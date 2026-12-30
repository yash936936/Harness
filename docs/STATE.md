# Current state

Updated 2026-12-31 against current `main` `02a349ec2171721cb69396745e2ae35431f9dfd0`. B1 and B2 are tested; B3 and B4 are built. B5-B7 are built on PR #250. B8 C12-C15 implementation is now committed on the same PR; latest B8 source head `c5caaf21f527550e7c077e5813a9b46c2b69cb26` has not yet completed required CI. Do not mark B8 built until a successful run covers the latest PR head. B8 is not marked built until the latest PR-head checks pass. Browser, real provider, real AGM/MCP and Vercel acceptance remain pending.


## B8 hardening implementation

Working branch: `feat/buildplan-b5-b7-approved-d122-2026-12-30`, PR #250.

- **C12:** task list responses now use 256-character previews, while task detail returns the full bounded stored prompt/result/error. The local API sanitizer allows up to 16,000 characters per field while retaining the 256 KiB response ceiling.
- **C13:** the CLI prints a one-time 256-bit startup secret. An exact same-origin POST exchanges it once for the process session token. Wrong, missing and replayed secrets are rejected. The browser retains the session token in same-origin `localStorage` token shared across browser tabs.
- **C14:** task execution uses a FIFO queue with one active task and at most 100 pending tasks; shutdown stops further dispatch and restart recovery marks queued tasks interrupted. Default daily coding budgets are 2,000 requests and 7.5M tokens, with soft warnings at 1,200 requests and 5M tokens; daily reservations use the project SQLite store.
- **C15:** the confidence schema now identifies the value as the model's own estimate and states that it cannot authorize a write by itself. D-121's independent-signal policy remains unchanged.
- Regression coverage has been added for 100 long Hindi task records, full task details, bootstrap-secret rejection/replay, serialized task execution and persistent daily budget defaults. Current-head CI is pending; these are implementation claims, not verified test results.

## Where we are

Harness is still a local research prototype. Current `main` contains B1-B4. PR #250 contains B5-B7 and remains open, unmerged and targeted at `main`. No browser acceptance, live provider acceptance, real AGM/MCP endpoint acceptance, or Vercel deployment acceptance is claimed.

## B5-B7 implementation

Working branch: `feat/buildplan-b5-b7-approved-d122-2026-12-30`, PR #250.

- **B5 M6-M8:** reconciles provider setup, credential references, separate provider/host/project consent, authenticated model-pool setup routes and UI from PR #248 onto current main. PR #248 had merged only into its B4 integration branch, not main.
- **B6 E1-E5:** adds loopback-only AGM REST, bounded recall before planning, nonce-fenced untrusted retrieval, read-only `memory_search`, approval-gated `memory_write`, separate external-memory consent in SQLite migration 20, and opt-in idempotent task summaries that still require owner approval.
- **B7 E6-E8:** adds the official MCP Streamable HTTP client pinned to `@modelcontextprotocol/client@2.5.0`, explicit search/write tool mapping, Settings controls for test/save/consent/enable/revoke/remove, and task-page recall status. No MCP stdio transport or host process launch is used.
- External memory stays disabled until the user saves an endpoint, grants separate consent, and enables it. Only literal loopback IP endpoints are accepted. API keys remain in CredentialStore; SQLite stores only a key reference.
- CI run #52772814926 passed on the latest PR head across Ubuntu and Windows on Node 20.19.0 and 22.12.0. Each matrix reports 1,796 passed and 19 skipped; docs, license, security and architecture performance checks also passed.
- The acceptance-gates job was explicitly **NOT RUN**. CI does not replace browser, real provider, real AGM or real MCP acceptance.

## Acceptance still pending

- T1 browser acceptance.
- T3 approval and diff feature acceptance.
- T4 model-pool feature acceptance with real provider/fallback behavior.
- T5 real local AGM acceptance, including writes, search, duplicates, hostile recall and server failure.
- T6 real MCP Streamable HTTP server acceptance.
- Live provider acceptance with owner-supplied credentials and consent.
- Accessibility and Vercel deployment acceptance.

## Decisions

- D-121 approved: model-pool orchestration remains disabled by default; no automatic local inference.
- D-122 approved: loopback-only external-memory endpoints, separate endpoint consent, AGM REST first, MCP Streamable HTTP second, no MCP stdio, retrieved data treated as untrusted, and memory writes gated by owner approval.
- D-110, D-117 and D-118 remain binding. `COMMAND_TOOL` remains disabled. Do not run host development commands, Docker/WSL/Crabbox, or host-command fallbacks.

---
**Next:** Return to [context.md](../context.md) before starting a new task.
