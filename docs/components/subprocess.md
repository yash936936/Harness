# Component: subprocess

> Area type: bundle. Location: `src/bundles/subprocess/`. This guide describes the local process service.

## Purpose

Runs a local child process with explicit argv, working directory, environment allowlist, timeout, and output limits. It returns structured completion results for expected process failures rather than throwing for every non-zero exit.

## Route (how control reaches it)

A host explicitly installs the service as `ctx.subprocess`. Callers use `run(command, args, options)`. The service uses Node child-process spawning without an implicit shell and tracks live process trees so cancellation, timeout, and process exit can terminate descendants.

## Config surface and invariants

- `cwd` sets the default working directory.
- `envAllowlist` controls which environment variables may be passed.
- `timeoutMs` defaults to no timeout; `maxOutputBytes` defaults to 1,000,000.
- Per-call environment keys must be included in the configured allowlist.
- Command arguments are passed separately; the service does not interpret a shell command string.
- Expected spawn, timeout, signal, and exit failures are represented in the result.

## Known limits

- This is host subprocess execution, not a sandbox.
- D-117 prohibits using this local subprocess service for governed coding-task commands. Those commands may run only through an explicitly selected remote cloud sandbox. D-110 separately holds Docker/WSL/Crabbox S0.
- Process-tree cleanup is best effort and platform-specific.
- See D-110 and the command execution scope in `docs/status.md`.

<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/bundles/subprocess/index.ts` | `Subprocess`, `name`, `apply` | **(no header comment)** |
| `src/bundles/subprocess/types.ts` | `SubprocessConfig`, `RunOptions`, `RunResult`, `WINDOWS_REQUIRED_ENV_VARS`, `SubprocessErrorKind`, `SubprocessError` | **(no header comment)** |

**Imports other areas:** (none)

**Tests:** `test/subprocess.test.ts`

<!-- END GENERATED -->

---
**Next:** Return to [`context.md`](../../context.md).
