# Retired desktop-shell benchmark toolkit

> **Disabled under D-117 and D-115. Do not run.** This historical folder is retained for reference only.

The former Electron/Tauri measurement scripts built and launched host applications and inspected host processes. That execution path is outside the current project scope and conflicts with the D-117 host-execution boundary.

All benchmark entrypoints now fail closed. The old `results.csv` is historical data, not current acceptance evidence. No desktop shell has been selected, built, or accepted.

Reactivation requires a new owner decision, a supported isolated execution boundary, and a fresh security review. Do not run `npm install`, `npm run measure:electron`, `npm run measure:tauri`, Electron Forge, or Tauri build commands from this directory.
