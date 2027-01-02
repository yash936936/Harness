# Changelog

## Unreleased

- Fixed sidebar with recent chats, one Settings window, an Install & guide page, Dark+ by default.
- `npm run harness` now rebuilds the screens, so it cannot serve an old build.
- VS Code style themes, icon toggle, themed footer, a Skills & commands page and a no-command install guide.
- Dark full-screen chat with recent conversations, formatted replies, a model picker and drag-and-drop uploads.
- Conversation layout for Chat, text file attachments, adjustable limits in Settings, and a Windows installer workflow.
- Local models through Ollama or LM Studio, set up in the UI.
- Chat is the home screen, with slash commands and live tool steps.
- Chat shows pending changes as readable added and removed lines.
- Added a Chat screen with follow-up messages, inline approve and deny, stop and revert.
- A saved provider now loads without restarting Harness.
- Added a compiled server and a `harness` command, installable from an `npm pack` tarball.
- The UI now asks before every file write.
- A task shows `failed` when an action was denied or blocked, or a file change failed.
- Added "Revert file changes" on finished tasks. It skips files edited since the task, and files over 2 MB.

## v0.1.0 (2026-12-31): first local prototype

- Fixed: every task started from the UI failed because the session-history code had been removed.
- Fixed: type errors in the session bootstrap route; updated tests for the one-time secret.
- Added: one-time sign-in link, `npm start`, first-run guide, larger interface text.
- Security: `.harness/` is now ignored by Git; added `form-action`, `Cross-Origin-Opener-Policy` and `Permissions-Policy` headers.

Known limits: no command execution; a saved provider needs a restart; live provider, AGM, MCP and Vercel acceptance have not been run. Credential encryption with a key file beside it does not protect against anyone who can read the project folder.
