# Component: sandbox-vercel

> Area type: bundle. Location: `src/bundles/sandbox-vercel/`. First provider selected under D-118.

## Purpose

Implements the one-shot Vercel Sandbox command adapter and a task-scoped workspace session provider. Task operations use fresh non-persistent sandboxes restored from the committed checkpoint, with deny-all networking and exact owner/lease/fence tags. The provider runs guest commands as a dedicated unprivileged Linux user and checks durable capability scope and lease fencing before remote execution.
## Route

A host integration registers `VercelSandboxProvider` with `ctx.sandbox` for one-shot commands. Task workspaces use `VercelWorkspaceSessionProvider` through `WorkspaceRuntime`, sharing the project's `SQLiteLeaseStore` and `SQLiteWorkspaceStore`. Both remote paths require project-scoped egress consent and the exact `vercel.com` host allowlist. The governed coding CLI does not register either provider and keeps `COMMAND_TOOL` filtered.
## Config and invariants

- Target SDK: `@vercel/sandbox@3.9.1`; it is present in the root package manifest and lockfile.
- Required host credentials are `VERCEL_TOKEN`, `VERCEL_TEAM_ID`, and `VERCEL_PROJECT_ID`. They stay in the host process and are never passed to guest commands.
- The one-shot provider and every task-workspace operation request `persistent: false`. Workspace creation publishes the initial manifest/checkpoint; command execution restores the committed checkpoint into a fresh operation sandbox, then publishes a new immutable snapshot and generation-CAS checkpoint. All sandbox networking remains `deny-all`.
- The workspace provider requires a project-matched egress status with consent and calls `assertAllowedHost('vercel.com')` before remote create/list/delete operations. Normal workspace operations do not retrieve or resume a named sandbox; close discovers resources through the provider tag and deletes only exact-scope matches.
- Task workspaces use a dedicated `harness` Linux user whose SDK-reported home must equal `/home/harness` exactly. Ephemeral sandbox tags use five fields: provider, stable workspace-scope SHA-256, role/snapshot SHA-256, combined owner/lease SHA-256, and fencing token. Commands use argv and a canonical workspace-relative cwd; realpath must remain under the workspace root.
- Provider execution rechecks the SQLite capability token, operation, path prefix, expiry, session binding, and current lease fencing token. Registered egress secrets are redacted from returned command output. Raw capability tokens are not sent to Vercel or persisted in plaintext.
- Workspace command output has one combined byte cap and registered egress secrets are redacted. If the cap is reached, captured output is suppressed entirely to avoid returning a partial secret. The provider calls Sandbox.snapshot() and requires status=created after initialization and every command. This captures the filesystem and stops the VM, so guest processes do not remain running between tool calls while workspace files persist. Disposable VMs are deleted with `deleteOrphanSnapshots: false` so committed checkpoint snapshots survive cleanup. The SDK's per-sandbox `keepLastSnapshots` policy remains separate from checkpoint retention.
- The one-shot adapter starts an empty sandbox. `VercelWorkspaceSessionProvider.enumerateWorkspace()` performs capability-checked metadata-only traversal through a bounded remote `find -P workspace` stream, launched from the dedicated user's home directory so a replaced workspace-root symlink is not followed as the command working directory. It parses NUL-delimited type, size, mode, link-count, and relative-path fields incrementally; rejects secret paths, symlinks, special files, hard links, case collisions, malformed metadata, and quota overflow; then sorts the bounded entries into canonical manifest order. This avoids the SDK's unbounded `readdir()` result array. Metadata enumeration does not read file contents. Snapshot collection separately hashes regular files through the no-follow guest reader, then persists the canonical manifest and checkpoint. GNU `find -printf` support and NUL preservation through the SDK logs stream remain unverified until authorized live acceptance.
## Known limits

- **Checkpoint progress DBG-186/187/192:** SQLite has a fenced, generation-CAS checkpoint pointer and checksum-verified reads. Provider creation now persists the initial empty manifest and generation-1 checkpoint before returning ready. Successful command completion now snapshots the resulting workspace, enumerates and hashes the immutable snapshot in a deny-all reader, persists its manifest, and CAS-advances the checkpoint generation before returning. Collection failure leaves the previous pointer intact and quarantines the session. Recovery validates the committed checkpoint in a fresh deny-all ephemeral reader and reconciles exact previous-fence orphan VMs before adoption. Manifest/checkpoint metadata can be committed while `running` only after provider-confirmed command completion and immutable snapshot creation. Transfer enumeration and active snapshot creation still require `transferring`.

**D-118 lifecycle DBG-195 through DBG-202:** Workspace creation, command execution, enumeration, snapshot/diff reads, and recovery use fresh `persistent: false` sandboxes restored from exact committed snapshots. Close and recovery discover provider-tagged resources and delete only known sandboxes with exact owner/lease/fence identity. Old-fence cleanup runs only after the previous lease is stale and the replacement lease is current. Checkpoint snapshots are preserved. Do not enable `COMMAND_TOOL`.
- `VercelWorkspaceSessionProvider` implements task-scoped session lifecycle, fenced command execution, capability-checked metadata enumeration, and `createSnapshot()` with per-file collect authorization and confirmed Vercel snapshot binding. PR #217 adds no-follow byte-read and stdin-to-staging primitives; PR #218 adds digest-only guest hashing and deterministic content-hashed manifests. The provider now implements the bounded snapshot transfer surface: validated manifests are persisted through `SQLiteWorkspaceSnapshotStore` under the active owner/lease/fence, and provider-level bounded `readSnapshotFile()` restores the exact immutable snapshot into a unique deny-all sandbox, requires the explicit `read` capability for the canonical path, and streams through the no-follow reader. Reader tags bind the snapshot ID and reader role; deletion failure quarantines only the matching active fence. `collectChanges()` compares the current tree against the persisted manifest using guest-computed hashes and returns sorted create/modify/delete metadata under the transfer lock. `readChangeFile()` rechecks the base diff under the transfer lock and streams the changed file through the no-follow reader. `uploadSnapshot()` validates a full snapshot import into an empty checkpoint, stages and re-hashes exact manifest files, verifies the installed tree, then publishes the immutable snapshot, manifest, and checkpoint generation. Incremental conflict-safe create/modify/delete apply is implemented in a disposable checkpoint restore. It preflights base hashes, stages and re-hashes bytes, installs through no-follow descriptors, verifies the final file set, and publishes only through generation CAS. Upload/apply remove the private staging directory before snapshot publication. Loop 16 recovery reconciles old-fence VM orphans without deleting checkpoint snapshots. Loop 17 now has independent-process SQLite transfer-lock and stale-fence regression tests. DBG-208 hardens the session CAS by requiring one affected row; DBG-209 requires stable workspace scope when reconciling reader VMs. Fresh CI verification remains pending.
- Restart adoption after lease expiry is implemented through provider-validated recovery, remote fence rotation, SQLite adoption, old-capability revocation, and bounded exact-fence VM orphan reconciliation. Fake-client tests cover stale operation/reader cleanup, foreign-fence preservation, and fail-closed discovery/deletion. Live Vercel restart acceptance and cleanup of unreferenced provider snapshots after uncertain snapshot creation remain open.
- The dedicated Linux user and private home provide task-level isolation inside the Vercel microVM; they are not a chroot or a per-path OS sandbox. Command capabilities constrain the working directory but do not constrain arbitrary file paths used by the command itself.
- Fake-client tests verify adapter decisions only. No live Vercel sandbox acceptance has been run; live SDK buffering, remote lifecycle, network policy, and process termination still require authorized cloud acceptance.
- Profile/CLI registration is intentionally absent. Keep `COMMAND_TOOL` disabled until fresh full CI, the whole-repository audit, live Vercel acceptance, and explicit policy integration pass.
- The one-shot adapter's existing output-capture tests do not establish live SDK internal buffering or remote process-tree termination. Stale draft PR #123 was closed as superseded.
- Root package overrides pin `@vercel/cli-config`'s nested Zod to 4.6.7 and `guarded-fetch`'s nested undici to 7.30.2. Current dependency-audit status is established by main CI, not the historical audit-branch report.
- S4 remains open and cloud-only. See [STATE.md](../STATE.md).
<!-- BEGIN GENERATED: do not edit between markers -->

### Files and exports

| File | Exports | Responsibility (first header-comment line) |
|---|---|---|
| `src/bundles/sandbox-vercel/guest-transfer.ts` | `WORKSPACE_READ_SCRIPT`, `WORKSPACE_HASH_SCRIPT`, `WORKSPACE_WRITE_SCRIPT` | Guest-side no-follow workspace byte transfer scripts. |
| `src/bundles/sandbox-vercel/index.ts` | `VercelSandboxCommand`, `VercelSandboxHandle`, `VercelSandboxClient`, `VercelSandboxConfig`, `VercelSandboxProvider` | Vercel Sandbox remote provider adapter. |
| `src/bundles/sandbox-vercel/transfer-streams.ts` | `WorkspaceRemoteEntry`, `WorkspaceFindRecordParser`, `BoundedBase64Decoder`, `WorkspaceStdinCommand`, `WorkspaceReadCommand`, `WorkspaceTransferRemoteUser`, `createWorkspaceTransferFileFromLogs`, `createWorkspaceTransferReadFile` | Bounded remote workspace byte readers, decoders, and staging writers. |
| `src/bundles/sandbox-vercel/workspace-filesystem.ts` | `VercelWorkspaceFileEntry`, `VercelWorkspaceFileStat`, `VercelWorkspaceFileSystem`, `WorkspaceTreeEntry`, `WorkspaceTreeEnumeration` | **(no header comment)** |
| `src/bundles/sandbox-vercel/workspace.ts` | `VercelWorkspaceCommand`, `VercelWorkspaceUser`, `VercelWorkspaceSandbox`, `VercelWorkspaceClient`, `VercelWorkspaceEgressGate`, `VercelWorkspaceProviderOptions`, `VercelWorkspaceSessionProvider` | Task-scoped Vercel Sandbox workspace session provider; persistent lifecycle remains D-118 non-compliant. |

**Imports other areas:** `app-core`, `architecture`, `sandbox`

**Tests:** `test/sandbox-vercel-guest-transfer.test.ts`, `test/sandbox-vercel-transfer-streams.test.ts`, `test/sandbox-vercel-workspace.test.ts`, `test/sandbox-vercel.test.ts`

<!-- END GENERATED -->

---
**Next:** Return to [context.md](../../context.md).


## Enumeration memory boundary

The provider now consumes a bounded remote `find -P workspace` stream from the dedicated user's home directory. NUL-delimited records are parsed incrementally, with output, entry, file-count, per-file and total-byte limits applied before canonical sorting. The provider no longer materializes a full SDK `readdir()` array; the local SDK helper remains for isolated unit tests.

Streaming enumeration rejects paths containing the Unicode replacement character because the SDK log API delivers text rather than raw filename bytes; this avoids treating a lossy decode as the original path. Directory size reported by find is validated but normalized to zero in the manifest metadata. Hard-linked files are rejected using find's link-count field.


## Byte-transfer primitives (draft PR #217)

The guest reader runs a fixed Node script as the dedicated workspace user. It opens the workspace root and every parent segment through held directory descriptors with `O_NOFOLLOW` via `/proc/self/fd`; it rejects symlinks, special files, hard links and privileged mode bits. It checks the declared size and SHA-256, then revalidates the root, leaf inode and parent path after reading. The script streams Base64 to command logs; the host decodes incrementally into bounded `WorkspaceTransferFile` chunks and verifies encoded length, decoded length, digest, exit status and cancellation. A digest-only mode uses the same no-follow read path and fixed-size buffer but emits only SHA-256, allowing manifest construction without transferring file contents to the host.

The guest writer streams stdin into a mode-0700 `.harness-transfer` tree under `/home/harness`, outside the workspace root. It opens staging parents without following symlinks, writes an exclusive temporary file, checks exact size and SHA-256, fsyncs it, and publishes without replacing an existing target. The staging tree is owned by the same dedicated user, so it is not an isolation boundary against same-user processes. Any future apply path must re-open and re-hash staged files before use while the transfer lifecycle is locked.

PR #218 also adds `createWorkspaceSnapshotManifestFromTree()`, which hashes files one at a time, checks sorted canonical metadata and aggregate file/entry/byte quotas, and computes the canonical manifest SHA-256. The manifest primitives are persisted through `WorkspaceSnapshotStore`; command completion now publishes generation-advanced checkpoints using those manifests. Diff collection is implemented. Staging cleanup and previous-fence orphan reconciliation are implemented in DBG-206. Conflict-safe atomic apply is implemented in DBG-204. Loop 17 cross-process concurrency acceptance and live Vercel acceptance remain pending. Linux `/proc/self/fd` and no-follow behavior still require final owner-authorized Vercel acceptance.


## Checkpoint upload, atomic apply, and crash-safe staging (DBG-203/204/206)

Full snapshot upload is allowed only when the durable checkpoint is empty. It validates the supplied manifest and exact workspace/task/session/fence, streams each file through the bounded stdin writer into private staging, reopens and hashes the staged file, then installs it through no-follow directory descriptors. The provider re-enumerates and rehashes the complete resulting tree, persists the manifest, and advances the checkpoint generation with CAS. It does not publish a checkpoint when validation or transfer fails.

Incremental `applyChanges()` is bound to the exact current checkpoint snapshot. It validates sorted unique paths, base manifest hashes, operation capabilities, quotas, and path collisions before mutation. It rechecks the restored base tree, uses no-overwrite creation, base-digest-checked modification, and digest-checked deletion inside a disposable deny-all restore. It publishes only after the final file set and hashes match the expected result and checkpoint CAS succeeds. Conflicts return without changing the checkpoint; failed operations discard the VM. Cleanup failure quarantines only the matching fence.

The upload path intentionally rejects non-empty checkpoints; incremental updates must use `applyChanges()`. Regression tests exist, but fresh GitHub Actions and live Vercel acceptance remain pending. Crash-window staging cleanup/restart reconciliation remains loop 16. Keep `COMMAND_TOOL` disabled.
