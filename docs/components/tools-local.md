# Component: tools-local

> Area type: bundle. Location: `src/bundles/tools-local/`. Generated source details are maintained between the markers below.

## Purpose

Registers project file tools and optional in-process search_code/list_code_files discovery. The sandbox-backed run_command factory is separate. File access is confined to the configured project root; discovery does not invoke a shell, ripgrep, or a subprocess.

## Route

profile-coding installs LocalTools with the project root, enables bounded in-process discovery, and keeps command registration disabled. The service registers tools through ctx.tools. Calls pass through the tool registry and policy hooks. run_command, when explicitly enabled by another permitted caller, delegates to ctx.sandbox.run; it must never invoke a host process.

## Config and invariants

- Root paths are resolved and confined before file access. Retrieval pins the root identity and rejects path escapes and symbolic-link path segments.
- Discovery excludes .git, .harness, node_modules, likely-secret paths, and symbolic links.
- Directory traversal is capped at 10,000 entries and depth 32. Search scans at most 1,000 files, 256 KiB per file, and 16 MiB total. Output is capped at 12,000 characters.
- Search and listing are read-only. Returned snippets are nonce-fenced untrusted project data.
- Reads and outputs are bounded. Secret reads default to false; .git internals are inaccessible through file tools.
- Writes use atomic/exclusive operations and reject ambiguous edits.
- Successful `write_file` and `edit_file` operations append a redacted `file.change` event with before/after SHA-256 hashes and the unified diff. The task store retains the full redacted diff separately and serves bounded pages. Secret-like paths are rejected for writes unless the explicit secret-access setting is enabled; when enabled, their diff content is still omitted from the audit event.
- Search is a bounded linear scan, not a complete index. A truncated result requires narrowing the path.
- Commands accept argv only and require a registered, explicitly selected remote provider. The coding profile keeps COMMAND_TOOL filtered until workspace transfer, safe result synchronization, lifecycle audit, and policy integration are complete.

## Known limits

- Path checks are defense-in-depth; the documented same-user parent-directory race remains a residual risk.
- D-110 prohibits Docker/WSL/Crabbox S0 work and all host command execution.
- D-117 permits only remote cloud sandbox execution; D-118 selects Vercel as the first provider.
- The Vercel adapter currently runs in an empty sandbox and does not synchronize project changes.
- commandRisk must be wired into policy signals; otherwise commands are held.
- See STATE.md and ROADMAP.md.

<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/bundles/tools-local/bounded-read.ts` | `ReadHandle`, `FileTooLarge` | The part of a file handle the bounded reader needs (lets tests supply a handle that misbehaves). |
| `src/bundles/tools-local/command.ts` | `CommandToolOptions`, `createCommandTool` | Sandbox-backed run_command tool factory. |
| `src/bundles/tools-local/git-harden.ts` | `GIT_READ_SUBCOMMANDS`, `HardenedGit`, `repoFilterDrivers`, `hardenGit` | SEC-04: a git command being *read-only* does not make it *harmless*. Git reads the repository's own |
| `src/bundles/tools-local/index.ts` | `READ_TOOL`, `EDIT_TOOL`, `WRITE_TOOL`, `LocalTools`, `name`, `apply`, `commandRisk`, `COMMAND_TOOL`, `hardenGit`, `repoFilterDrivers`, `GIT_READ_SUBCOMMANDS`, `confine`, `isInside`, `PathRefused` | **(no header comment)** |
| `src/bundles/tools-local/paths.ts` | `isInside`, `PathRefused`, `confine`, `relNorm`, `isHarnessInternal`, `isGitInternal`, `DirIdentity`, `dirIdentity`, `assertSameDir`, `isSecretPath` | **(no header comment)** |
| `src/bundles/tools-local/risk.ts` | `COMMAND_TOOL`, `commandRisk` | **(no header comment)** |
| `src/bundles/tools-local/types.ts` | `LocalToolsConfig`, `LocalToolsConfigError` | **(no header comment)** |

**Imports other areas:** `architecture`, `policy-gates`, `sandbox`, `tool-registry`

**Tests:** `test/tools-local-fallback-race.test.ts`, `test/tools-local-races.test.ts`, `test/tools-local-retrieval.test.ts`, `test/tools-local.test.ts`

<!-- END GENERATED -->

---
**Next:** Return to [context.md](../../context.md).
