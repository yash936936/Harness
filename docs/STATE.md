# Current state

Updated 2026-12-30 against current `main` `02a349ec2171721cb69396745e2ae35431f9dfd0`. B1 and B2 are tested; B3 and B4 are built. B3 PR #242 and B4 mainline reconciliation PR #249 are merged. D-121 is approved (2026-12-29). D-122 was approved by the owner on 2026-12-30. B5, B6 and B7 are being implemented together on PR #250; they remain in progress until current-head CI passes. T1 browser acceptance and T4 feature acceptance remain pending.

## Where we are

Harness is still a local research prototype. The current mainline has B1-B4. No browser acceptance, live provider acceptance, real AGM/MCP endpoint acceptance, or Vercel deployment acceptance is claimed.

## B5-B7 implementation

Working branch: `feat/buildplan-b5-b7-approved-d122-2026-12-30`, PR #250 targeting `main`.

- **B5 M6-M8:** reconciles the provider setup, credential references, separate provider/host/project consent, model-pool setup routes and UI from PR #248 onto current main. PR #248 had merged only into its B4 integration branch, not main.
- **B6 E1-E5:** adds loopback-only AGM REST, bounded recall before planning, fenced untrusted retrieval, read-only `memory_search`, approval-gated `memory_write`, a separate external-memory consent record in SQLite migration 20, and opt-in idempotent task summaries that still require owner approval.
- **B7 E6-E8:** adds the official MCP Streamable HTTP client pinned to `@modelcontextprotocol/client@2.5.0`, explicit search/write tool mapping, Settings controls for test/save/consent/enable/revoke/remove, and task-page recall status. No MCP stdio transport or host process launch is used.
- External memory stays disabled until the user saves an endpoint, grants its separate consent, and enables it. Only literal loopback IP endpoints are accepted. API keys remain in CredentialStore; SQLite stores only a key reference.
- PR #250 CI is pending on the latest head. Original B5 PR #248 had 10/10 CI checks green, but its acceptance-gates job was explicitly NOT RUN. That result does not substitute for PR #250 CI or browser acceptance.

## Acceptance still pending

- T1 browser acceptance.
- T3 approval and diff feature acceptance.
- T4 model-pool and external-memory feature acceptance, including actual local AGM and MCP server workflows.
- Live provider acceptance with owner-supplied credentials and consent.
- Accessibility and Vercel deployment acceptance.

## Decisions

- D-121 approved: model-pool orchestration remains disabled by default; no automatic local inference.
- D-122 approved: loopback-only external-memory endpoints, separate per-endpoint consent, AGM REST first, MCP Streamable HTTP second, no MCP stdio, retrieved data treated as untrusted, and memory writes gated by owner approval.
- D-110, D-117 and D-118 remain binding. `COMMAND_TOOL` remains disabled. Do not run host development commands, Docker/WSL/Crabbox, or host-command fallbacks.

---
**Next:** Return to [context.md](../context.md) before starting a new task.
