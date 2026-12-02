## 2026-12-02 PR stack and CI checkpoint

- PR #218 remains a draft stacked on PR #217. Its latest code head `813ae0b36ef11231ad619a9a97b02169b14915a5` passed full GitHub Actions run [#1731](https://github.com/yash936936/Harness/actions/runs/46820323695): Ubuntu/Windows Node 20.19.0 and 22.12.0 typecheck, lint, tests; docs/component drift; secrets/dependencies; license inventory; architecture performance baseline; and `ci-pass`.
- CI failures were resolved without weakening provider checks: test fixtures now model ephemeral restores and safe cleanup, guest/Base64 chunk sizes respect three-byte alignment, hash-mode tests assert the correct argument offset, and restored checkpoints validate expiry against immutable snapshot retention rather than the expired session lease.
- Checkpoint metadata remains valid for the configured provider snapshot retention window (maximum seven days), while publication still requires the active owner/lease/fence. This allows recovery after the old lease expires without extending the provider snapshot.
- PR #217 remains a draft stacked on the PR #216 feature branch. Its latest recorded CI run #1705 passed, but the stack still needs base-branch reconciliation before mainline merge. PR #213, #209 and #211 also require base-branch reconciliation.
- PR #216 is merged into the PR #212 branch, and PR #212 is merged into main. PR #219's snapshot-reader implementation is included in PR #218; its documentation/event-log changes still need synchronization before closing it as superseded.
- The Vercel component inventory was regenerated and the docs check passed. No local host commands or live Vercel calls were run. The append-only event log still requires the approved remote script runner. COMMAND_TOOL remains disabled.

## 2026-12-02 snapshot list read-amplification optimization (DBG-213)

- Snapshot-store list previously loaded IDs and then called get() once per ID. Each read reloads the SQLite database, creating an N+1 full-database read pattern for up to 100 manifests.
- list() now performs one database.read() and steps the prepared statement row by row, validating record and manifest digests while retaining only parsed results.
- Existing snapshot-store tests cover ordering and digest validation. No local test or performance benchmark was run; fresh CI and a large-manifest list benchmark remain pending.

## 2026-12-02 incremental directory-delta correctness (DBG-212)

- collectChanges previously compared only files, so empty-directory add/remove and directory-mode changes were silently omitted. applyChanges also checked only the final file set.
- Incremental diff now fails closed for directory removal, empty-directory creation, and directory-mode changes because WorkspaceChange currently models file operations only.
- New directories are allowed only as mode-0755 parents required by newly created files. Apply verifies the base directory set/modes and the final directory set/modes before checkpoint publication.
- Added regressions for empty-directory addition, directory removal, and directory-mode changes. Provider-level directory-delta and nested-parent apply tests are added; fresh CI remains pending.
- No local tests/typecheck or live Vercel calls were run.

## 2026-12-02 immutable snapshot reads during command execution

- Snapshot-file reads now accept both ready and running workspace sessions. Each read restores the exact immutable checkpoint snapshot into a separate non-persistent deny-all reader sandbox, so it does not access or mutate the command's active sandbox.
- The read capability, egress consent, session fence, and workspace scope are rechecked before transfer, between chunks, and at completion. Cleanup failure still quarantines only the matching fence.
- Added a regression that transitions the session to running, reads the immutable snapshot successfully, and restores the ready state.
- CI remains unverified. No local tests or live provider calls were run.

## 2026-12-02 checkpoint manifest integrity audit (DBG-211)

- Found that the fenced snapshot metadata delete method could delete the manifest currently referenced by the durable checkpoint pointer when called by the valid current owner.
- The delete transaction now checks the current checkpoint snapshot ID and rejects deletion of that manifest. Older unreferenced snapshots remain deletable under the current fence.
- Added a regression that advances generation 1, attempts to delete its manifest, and verifies the checkpoint target remains readable.
- CI remains unverified; no local tests/typecheck or live Vercel calls were run.

## 2026-12-02 workspace enumeration memory audit (DBG-210)

- WorkspaceFindRecordParser previously retained a map and set entry for every ancestor prefix, multiplying memory use for deep paths beyond the stream's entry/output bounds.
- Replaced prefix retention with one case-folded full-path map entry per record. Streamed-tree and manifest validation now check each immediate parent once, requiring an explicit directory with exact spelling. This catches missing parents, file parents, and case-mismatched parents independent of stream order.
- Added tests for missing immediate and intermediate parent directories; existing unsorted, file-parent, and case-collision cases remain.
- No local tests/typecheck or memory benchmark was run. CI and a bounded large/deep tree benchmark remain pending.
- Next: continue the D-110/D-117 repository trace, review workspace snapshot/manifest persistence and resource bounds, refresh generated component docs through the approved runner, then obtain full CI. Keep COMMAND_TOOL disabled.

## 2026-12-02 Loop 17 audit hardening: SQLite CAS and reader ownership

- DBG-208 found that transitionSession could report success when its conditional UPDATE changed zero rows but another process had already moved the row to the requested next state. This could let two processes both believe they acquired ready-to-transferring.
- Fixed by requiring SQLite changes() === 1 immediately after the conditional UPDATE. The independent-process worker test already attempts the competing transition and now covers this no-op path.
- DBG-209 removed a permissive orphan-reader fallback that accepted a standalone digest without a stable workspace-scope tag. Recovery and close now require the stable workspace binding, reader/snapshot digest, and exact owner/lease/fence, or the explicitly recognized legacy composite format.
- Added a recovery regression with an unscoped reader-shaped resource that must not be deleted.
- CI remains unverified. No local tests/typecheck or live Vercel calls were run.
- D-110/D-117 audit is still a scoped trace, not a full repository sign-off. Runtime source has one direct Subprocess consumer, the D-110-held Crabbox adapter; evaluation and desktop benchmark scripts contain separate host process paths and need continued classification. COMMAND_TOOL remains disabled.

## 2026-12-02 Loop 17 cross-process concurrency and stale-fence acceptance

- Added an independent Node worker that acquires the durable SQLite `ready -> transferring` CAS from a second process and holds it while the parent attempts a competing transition. The parent is rejected while the lock is held and succeeds after release.
- Added a second-process stale-owner test: after recovery adopts a higher fencing token, a worker using the old owner/lease/fence cannot transition the session.
- The tests use the same `tsx` process-launch pattern as the existing SQLite multi-process suite. No provider-side code changes were needed because upload/apply/snapshot operations share this durable session-state CAS.
- No local tests/typecheck or live Vercel calls were run. PR #218's latest head has no GitHub Actions runs; the only status is a Vercel build-rate-limit failure. PR #216 is merged; #217 remains stacked and #218/#219 are not mergeable. The append-only event log and generated component inventory were not regenerated because no approved remote command runner is available; D-117 prohibits local host commands and no command event was fabricated.
- Next: whole-repository D-110/D-117 reachability, security, edge-case, and performance audit; obtain an approved remote runner for documentation/event scripts; then fresh full CI and live Vercel acceptance last. Keep `COMMAND_TOOL` disabled.

## 2026-12-02 Loop 16 staging cleanup and restart reconciliation

- Full upload and incremental apply now remove the private `.harness-transfer` directory through a no-follow guest script before snapshot publication. Cleanup is non-recursive; any leftover file or symlink aborts publication.
- Recovery now enumerates provider-tagged resources after validating that the old lease is stale and the replacement lease is current. It removes only known resources with exact prior workspace scope and owner/lease/fence, preserving snapshots with `deleteOrphanSnapshots: false`.
- Foreign/newer fences are preserved. Discovery is capped at 10,000 provider-tagged resources. Incomplete listing, unknown old-fence names, stale replacement leases, scan-limit overflow, and cleanup failure abort recovery before adoption.
- Regression coverage includes staging leftovers, symlink staging, cleanup-before-snapshot ordering, unchanged checkpoint after cleanup failure, stale operation/reader orphan deletion, foreign-fence preservation, and listing/deletion failure.
- No local tests/typecheck or live Vercel calls were run. Fresh full CI remains required.
- Next: Loop 17 cross-process concurrency and stale-fence acceptance, then the repository-wide security/performance audit. Keep `COMMAND_TOOL` disabled.

## 2026-12-02 snapshot reader authorization and cleanup hardening

- Snapshot file reads now require the explicit `read` capability for the exact canonical path instead of reusing `collect`.
- Reader tags bind the active workspace scope, reader role, and exact snapshot ID while staying within the provider tag limit.
- Reads use bounded Base64-aligned chunks and recheck the active fence, egress consent, and capability between chunks and at completion.
- If temporary reader deletion cannot be confirmed, the matching active workspace fence is quarantined as `unknown`; a newer fence is never mutated. The original transfer failure is retained in the cleanup error.
- Regression coverage adds read-capability separation and cleanup-failure quarantine. No local tests/typecheck or live Vercel calls were run. Fresh full CI is required.
- Next: verify the complete PR #218 stack with fresh Ubuntu/Windows Node 20/22 CI, then continue conflict-safe atomic apply and staging/restart reconciliation. Keep `COMMAND_TOOL` disabled.

## 2026-12-02 PR #218 command checkpoint advancement

- Command completion now creates a provider snapshot, restores that exact snapshot into a temporary deny-all reader, enumerates and hashes its contents, persists the manifest, and CAS-advances checkpoint generation N to N+1 under the unchanged running-session fence before returning the command result.
- Execution requires execute, list, and collect operations with root-scoped list/collect authority. Collection failure preserves the previous checkpoint and moves the active session to unknown.
- Regression tests cover generation 1 to 2 advancement and preservation/quarantine on collection failure.
- Still open: checkpoint-based recovery and D-118. Workspace creation and reattachment still use persistent:true and named sandbox get/resume. Fresh CI is not available for latest head 7cf1a44182a6a415a1d5578141475422b45d8e6c; no local tests/typecheck or live Vercel acceptance were run.
- Next: replace named persistent lifecycle with ephemeral snapshot restore, then validate restart adoption and cleanup crash windows. Keep COMMAND_TOOL disabled.

## 2026-12-02 PR #218 CI failure reconciliation

- Historical run #1709 (46602561188) failed: all four platform typecheck jobs hit TS2304 for missing limits in the merge-tree version of test/sandbox-vercel-transfer-streams.test.ts; the docs job found a stale generated export order.
- The latest branch test file now defines WorkspaceTransferLimits at module scope and passes the full metadata fixture to hash tests. The current component inventory was regenerated from source order, and the failure ledger was regenerated from events.
- The failed run is on an older merge commit and does not validate the latest branch. No GitHub Actions workflow run is present for the latest head; no local typecheck/tests were run.
- Next: continue checkpoint generation advancement and ephemeral restore/recovery work, then obtain fresh full CI. Live Vercel acceptance remains deferred.

## 2026-12-02 PR #218 initial checkpoint publication

- VercelWorkspaceSessionProvider.create() now requires snapshot and checkpoint stores, persists an empty validated manifest, and CAS-publishes checkpoint generation 1 before returning the new session as ready.
- SQLiteWorkspaceSnapshotStore.save() accepts the initial creating session state; checkpoint advancement was already fenced for creating.
- Creation cleanup preserves provider snapshots if checkpoint publication fails, rather than requesting deletion of potentially referenced snapshots.
- Added a regression asserting generation 1 and its matching empty manifest are durable before the session becomes ready. Fake snapshot IDs are now unique per snapshot operation.
- This does not finish DBG-188: command execution still does not advance the checkpoint, recovery still uses named sandbox retrieval, and task sandboxes still request persistent:true, contrary to D-118.
- No local tests/typecheck were run. Fresh Ubuntu/Windows Node 20/22 CI remains required; live Vercel acceptance remains deferred.

## 2026-12-02 PR #218 checkpoint-store progress

DBG-187 also corrected the state boundary: manifest/checkpoint metadata may be committed in `running` after command completion and provider-confirmed snapshot creation. Active enumeration/snapshot creation remains forbidden in `running` and uses `transferring`. Latest head is `46f878ba648fb8597c89d5969423bc33003b0336`; no GitHub Actions workflows have run. The sole check is Vercel Preview Comments, not CI. No local tests/typecheck have been run.

DBG-187 tightened checkpoint integrity and lifetime checks: indexed columns must match the checksummed JSON, expired pointers are rejected, checkpoint expiry cannot exceed session/lease expiry, and `running` is accepted for post-command checkpoint publication. Added tests for these cases. Provider integration is still pending.

- Added `WorkspaceCheckpoint` and `WorkspaceCheckpointStore` contracts plus SQLite migration 8.
- Implemented SHA-256 checked checkpoint reads and fenced generation compare-and-set advancement. A pointer can only reference a snapshot manifest saved by the same active owner/lease/fencing token.
- Added tests for generation 1 publication, stale generation replay, generation 2 advance, stale-owner rejection, uncommitted snapshot rejection, and competing generation-zero advances from two SQLite store instances.
- Commits: `6c92c460` (initial implementation), `57bba902` (migration syntax correction), `b234d36` (concurrent CAS test), `712fa8b` (expiry/integrity hardening), `7768e7c` (post-command manifest metadata commit), `46f878b` and `8b410e7` (state/docs corrections), `fb7c048` (verification status refresh).
- Latest branch head: `fb7c04884f9bfd33d667c2d1f69784163e699b40`. GitHub Actions workflow runs: 0. No local tests/typecheck have been run. The only prior check was Vercel Preview Comments, not CI.

## 2026-12-01 PR #218 remaining transfer work and decision blocker

- Re-read `docs/script.md`, current PR #218, the default branch, active branch instructions, workspace contracts, Vercel component guide, and accepted decisions.
- Corrected DBG-184's disposition in DBG-185: D-118 already requires non-persistent sandboxes. The current provider's `persistent: true` and named-sandbox reattachment/recovery are implementation non-compliance; no owner clarification is required to follow the accepted decision.
- Vercel documentation confirms explicit snapshots can be created from non-persistent sandboxes and restored into newly created non-persistent sandboxes. The required redesign is a fenced durable checkpoint pointer plus fresh ephemeral sandbox restore for each operation. Provider upload, staging recovery, and atomic apply remain blocked until this lifecycle is implemented and tested.
- Actual PR head observed: `1f518a263cce68f65470abcc5ef51537acdd44c9`. Its only check run is Vercel Preview Comments (success, not a test); GitHub Actions workflow runs: 0. CI is unverified. No local commands or live Vercel calls were run.
- Default branch `main` remains `f10b42d431d1def70272ffd543945ea078340f48`; PR #218 remains draft and open. Vercel deployment rate limiting is separate from GitHub Actions verification.

---

## 2026-12-01 PR #218 fenced snapshot creation

- Draft PR #218: [hash workspace files for snapshot manifests](https://github.com/yash936936/Harness/pull/218), stacked on PR #217.
- Added a digest-only guest hash mode using the existing no-follow reader and fixed-size buffer. It returns only SHA-256, validates exact file size, and rechecks root/parent/leaf identity.
- Added a bounded host hash-command adapter with stdout/stderr caps, strict digest parsing, exit-code checks, abort handling, and remote process cleanup.
- Added deterministic manifest construction from sorted workspace metadata. Files are hashed sequentially; canonical paths, secret exclusion, modes, per-file/file-count/entry-count/aggregate-byte quotas, metadata totals, and canonical manifest SHA-256 are validated.
- Added `VercelWorkspaceSessionProvider.createSnapshot()`: it requires matching task/session/workspace/fence scope plus both list and collect operations, checks collect authorization at the root and each file, hashes one file at a time, seals the sandbox, binds the manifest to the confirmed Vercel snapshot ID, and persists it through `SQLiteWorkspaceSnapshotStore`.
- Static review found and fixed a newline-escaping defect in the generated guest hash script. The first PR #218 CI run #1706 found stale generated component documentation; the generated inventory has been corrected. Full CI on the corrected head is still pending.
- SQLite snapshot-manifest persistence is implemented and fenced by owner, lease, and fencing token. A concurrency audit corrected that earlier interpretation: `running` denotes an active command. Live transfer operations now acquire the `transferring` state, and the snapshot store rejects `running` sessions. `readSnapshotFile()` is implemented using an isolated snapshot restore and bounded no-follow streaming. `collectChanges()` now returns sorted create/modify/delete metadata against the persisted base manifest under the transfer lock. `readChangeFile()` is implemented with diff revalidation and bounded streaming. Snapshot upload, staging cleanup/restart reconciliation, conflict-safe apply/recovery, and live Vercel acceptance remain open. `COMMAND_TOOL` remains disabled.

## 2026-12-01 PR #218 no-follow hashing and snapshot manifest primitives

- Draft PR #218: [hash workspace files for snapshot manifests](https://github.com/yash936936/Harness/pull/218), stacked on PR #217.
- Added a digest-only guest hash mode using the existing no-follow reader and fixed-size buffer. It returns only SHA-256, validates exact file size, and rechecks root/parent/leaf identity.
- Added a bounded host hash-command adapter with stdout/stderr caps, strict digest parsing, exit-code checks, abort handling, and remote process cleanup.
- Added deterministic manifest construction from sorted workspace metadata. Files are hashed sequentially; canonical paths, secret exclusion, modes, per-file/file-count/entry-count/aggregate-byte quotas, metadata totals, and canonical manifest SHA-256 are validated.
- Static review found and fixed a newline-escaping defect in the generated guest hash script. The first PR #218 CI run #1706 found stale generated component documentation; the generated inventory has been corrected. Full CI on the corrected head is still pending.
- Provider lifecycle/capability/fencing integration and SQLite manifest persistence are implemented for snapshot creation. Diff collection, staging cleanup/restart reconciliation, conflict-safe apply/recovery, and live Vercel acceptance remain open. `COMMAND_TOOL` remains disabled.

## 2026-12-01 PR #217 bounded byte-transfer primitives verified

- PR #217 head `77db489143f375164c66078127a5190431f9a0ca`; full CI #1689 (`46600698393`) passed all mandatory jobs and `ci-pass`.
- Ubuntu Node 20.19.0 and 22.12.0: 77 test files passed, 1,469 tests passed, 10 skipped. Windows Node 20.19.0 and 22.12.0: 77 test files passed, 1,445 tests passed, 34 skipped.
- Added guest no-follow file reads and private staging writes, bounded base64 log decoding, contiguous chunk offsets, SHA-256/size checks, cancellation and remote process cleanup. Regression coverage includes symlink/hard-link rejection, path traversal/control characters, concurrent path replacement, invalid/corrupt streams, oversized chunks, and staging cleanup.
- CI #1676 parser and generated-doc failures were corrected. CI #1687 stale cleanup expectations were corrected. Final docs, security/dependency, license, architecture benchmark, and full platform matrix passed.
- This is not full workspace transfer integration: `WorkspaceTransferProvider`, snapshot manifest/hash production, aggregate quotas across a snapshot, diff collection, atomic apply/recovery, and live Vercel acceptance remain pending. `COMMAND_TOOL` remains disabled. No local commands or live Vercel calls were run.

## 2026-12-01 PR #217 bounded workspace byte-transfer primitives

- Draft PR #217 is stacked on PR #216. It adds a no-follow guest reader, bounded Base64 log decoding, exact size/SHA-256 verification, a streamed stdin writer, and mode-0700 staging under the dedicated `/home/harness` user.
- The reader opens each path component through held directory descriptors with `O_NOFOLLOW`, rejects symlinks, special files and hard links, and revalidates the path and inode after reading.
- The staging tree is outside the workspace root but owned by the same dedicated user. It is not an isolation boundary against same-user processes; the future apply path must re-open and re-hash every staged file before applying.
- CI #1689 (`46600698393`) passed the full required matrix: Ubuntu and Windows on Node 20.19.0 and 22.12.0, typecheck, lint, tests, docs/component drift, security/dependency checks, license inventory, architecture benchmark, and `ci-pass`. The acceptance-gates job remains informational and was not run.
- Provider lifecycle integration, snapshot manifests, aggregate quotas, diff collection, staging cleanup/restart recovery, atomic apply, and live Vercel acceptance remain pending. No local commands or live Vercel calls were run.

## 2026-12-01 PR #216 full CI verification

- CI #1673 (`46596679938`) passed all 10 mandatory jobs: Ubuntu/Windows Node 20.19.0 and 22.12.0, docs/component drift, dependency/security, license inventory, architecture benchmark, and `ci-pass`.
- The streaming enumeration path runs `find -P workspace` from the dedicated user's home directory, uses `%#m`, parses NUL-delimited metadata incrementally, and retains entry/output/file/byte quotas, secret-path rejection, hard-link rejection, and canonical sorting.
- Automated review threads for the root-path race, directory-size normalization, and mode formatting are resolved. No local commands or live Vercel test were run. GNU `find -printf` availability and SDK log NUL preservation remain final owner-authorized acceptance checks.

## 2026-12-01 PR #216 full-matrix verification restart

- CI #1648 exposed only a Windows Node 20.19.0 timeout in the SQLite budget-reservation worker test. The test file now allows 30 seconds per test and 60 seconds for hooks; this is test-only.
- The later run #1658 was cancelled during the matrix. Its single-job rerun passed Ubuntu Node 20, while the other matrix jobs remained cancelled. It is not full-CI evidence.
- Fresh full Ubuntu/Windows Node 20/22 CI is required. Live Vercel acceptance remains deferred.

## 2026-12-01 PR #216 Windows test follow-up

CI #1648 passed both Ubuntu Node versions, Windows Node 22, docs/security/license checks and the architecture benchmark. Windows Node 20 timed out the unrelated SQLite budget reservation worker test at 5 seconds; cleanup then saw the still-active worker's temp directory. The test file now has a 30-second test timeout and 60-second hook timeout. Fresh CI is pending.

## 2026-12-01 PR #216 review corrections

- Bound the enumeration command to the dedicated user's home directory: it now runs `find -P workspace` with `cwd: user.homeDir`, rather than making the mutable workspace directory the process cwd. A workspace-root symlink swap is therefore not followed as the starting point.
- Switched GNU find mode output to `%#m` and expanded parser coverage for one-to-four octal digits, including zero-padded and unpadded zero modes. Privileged modes remain rejected. Confirmed the parser already normalizes nonzero directory sizes to zero.
- Resolved all three automated review threads after verifying the code changes or existing correction. Fresh CI is pending; no local command or live Vercel test was run.

## 2026-12-01 PR #216 parser edge-case follow-up

- Hardened streaming find parsing for unsorted traversal: file-parent collisions are rejected regardless of whether the child or parent record arrives first.
- Accept native nonzero directory size from GNU find while returning directory sizeBytes as zero.
- Reject U+FFFD in decoded paths to avoid silent invalid-UTF-8 path substitution.
- Added regression tests. Latest full CI run is pending; no live Vercel command was run.

## 2026-12-01 PR #216 streaming enumeration

- Provider list now uses remote argv-only find with NUL-delimited metadata, parsed incrementally.
- Added link-count parsing and hard-link rejection; the parser accepts filesystem traversal order and the collector sorts the bounded entries.
- Added output-byte, entry, file-count, per-file and total-byte limits.
- Mock tests cover unsorted records, paths with spaces, hard links, entry overflow and list-capability gating.
- CI pending. No live Vercel command was run; GNU find -printf and NUL preservation through SDK logs remain final acceptance checks.

# Historical status log

## 2026-12-01 provider workspace enumeration review

- Found that provider-backed workspace metadata enumeration enforced `maxEntries` only after materializing and sorting the directory's names. PR #212 rejects an oversized listing immediately after `readdir()`, before secondary name-array allocation and per-entry metadata calls; its test verifies early rejection and normal snapshot cleanup.
- The Vercel SDK has already materialized the `readdir()` array, so SDK-internal allocation is not bounded. Paged/streaming listing remains a provider capability gap.
- Main already performs provider metadata enumeration with secret-path, symlink, special-file, case-collision, root-containment, and quota checks. PR #212 adds exact root/entry realpath identity, rejects hard-linked regular files unless `nlink === 1`, and rejects oversized directory listings before local sorting/traversal. The SDK's initial `readdir()` allocation remains unbounded. Actual byte transfer, no-follow byte reads/writes, hashes, conflict-safe apply, and live Vercel acceptance remain open. Provider-validated recovery/adoption exists through PRs #203-204; uncertain remote tag/snapshot reconciliation and cleanup when egress consent is revoked remain open. PR #212 source head `0a319bcccd034f3b49e343adb1196490e79a394e` passed all 10 mandatory jobs in run #46556923466. The latest docs/event-log head `93810ee9152cf76b33ad960e1f5f6864c13d25e8` passed all 10 mandatory jobs in run #46558661468. An earlier docs-sync run had one transient Ubuntu Node 22 5-second timeout, which passed on isolated retry without code changes. No live provider call was made.


> This file is a dated implementation history, not the active project status. Use [STATE.md](STATE.md) for verified current state and [ROADMAP.md](ROADMAP.md) for the active completion order.

## 2026-11-21 router host process boundary

- Moved CommandBackend and its process/hash helpers from src/bundles/router/backends.ts into scripts/router-command-backend.ts.
- scripts/eval-router.ts and the dedicated router tests import the evaluation-only adapter directly. The runtime router bundle no longer exports a host-executable backend.
- Added a regression test asserting CommandBackend is absent from the runtime router export surface.
- This does not close the full D-110/D-117 audit: the generic Subprocess service, local retrieval bundles, Crabbox source, other scripts, desktop paths, and downstream construction still need reachability review.
## 2026-11-21 persistent Vercel workspace session provider (PR #175)

- Added VercelWorkspaceSessionProvider alongside the one-shot Vercel adapter. It creates persistent Vercel sandboxes with deny-all networking, a dedicated unprivileged Linux user, hashed scope tags, and bounded snapshot retention.
- Remote create/get/snapshot/delete operations require project-matched egress consent and the exact vercel.com allowlist. Execution rechecks SQLite session ownership, capability scope/revocation, and the current lease fencing token.
- Commands use argv, a canonical workspace-relative working directory with realpath containment checks, a combined output-byte cap, registered-secret redaction, and bounded timeout/cancellation handling. Truncated output is suppressed entirely to avoid partial-secret disclosure.
- Sandbox.snapshot() must return status=created after initialization and every command. This captures the filesystem and stops the VM between calls, so guest processes do not survive while workspace files persist. Close confirms sandbox deletion and requests asynchronous orphan-snapshot deletion.
- Fake-client tests cover lifecycle, egress, scope-tag mismatch, capability path/revocation, stale fencing, output caps, timeout, secret redaction, and cleanup failure. Mandatory Ubuntu/Windows Node 20/22 PR CI passed.
- This is not live Vercel acceptance. Provider-validated recovery/adoption, restart recovery, byte transfer, secret/symlink-safe source enumeration, conflict-safe apply, and CLI registration remain open. COMMAND_TOOL remains disabled.

## Vercel workspace home boundary (PR #195)

- The SDK-created `harness` user's home directory must equal `/home/harness` exactly.
- The provider rechecks this value after sandbox reattachment before resolving the workspace root or command working directory.

## 2026-11-21 Vercel workspace snapshot lifetime bounds (PR #190)

- `snapshotExpirationMs` now has a hard maximum of seven days.
- Workspace creation rejects a TTL longer than the configured snapshot expiration, preventing a session record from outliving its durable provider snapshot.
- Added regression coverage for the hard ceiling and TTL mismatch; synchronized the Vercel component guide.


- `maxPendingOperations` now has a hard maximum of 4096, bounding queued semantic work even when callers override the default.
- `reindexBatchSize` now has a hard maximum of 1000, bounding each embedding/vector-upsert batch.
- Added configuration regression tests for values above both ceilings and synchronized component docs.

## 2026-11-21 bounded semantic sidecar metadata (PR #181)

- Rebuild writes only active semantic facts to the disposable index sidecar, preserving insertion order and source byte ranges, without first writing every historical row to a temporary file.
- Normal updates/deletions compact the sidecar when it exceeds max(64 KiB, active fact count × 256 bytes).
- The authoritative append-only semantic event log is never truncated or rewritten.
- Added tests for 1,200 replacements of one fact and for delete/reinsert ordering after a sidecar rebuild; both verify that history remains intact while sidecar size stays bounded.

## 2026-11-21 shared secret-path policy for workspace transfer (PR #179)

- Moved the existing model-facing secret-path matcher into src/architecture/secret-paths.ts and reused it from both tools-local and workspace transfer validation.
- Workspace transfer paths now reject .env variants, SSH/AWS credential paths, private keys/certificates, credential/service-account files, secrets manifests, and Harness/Git/dependency internals (.harness, .git, node_modules).
- Added manifest path regression cases. This is a local validation guard; provider-side enumeration must still reject symlinks and special files before producing a manifest.
## 2026-11-21 bounded retrieval-rank index preparation (PR #177)

- Added configurable and hard-capped limits for raw file paths, total source bytes, line count, per-file chunk count, total prepared chunks, and prepared UTF-8 chunk bytes.
- Chunk generation enforces count and byte budgets incrementally rather than building unbounded chunk arrays first.
- retrieval-rank rejects truncated ripgrep file listings and over-budget index batches before vector-store mutation. Excessive line counts are rejected before creating the line array; search skips files exceeding per-file chunk limits.
- Added regression tests for hard ceilings, source/list/chunk budgets, line-count rejection, and no vector-store open on preparation-limit failures.
- This bounds retrieval-rank preparation only. Semantic reindex metadata scans, other prepared chunk lists, and measured large-store/large-file memory remain open.

## 2026-11-21 shared secret-path policy for workspace transfer (PR #178)

- Moved the existing model-facing secret-path matcher into src/architecture/secret-paths.ts and reused it from both tools-local and workspace transfer validation.
- Workspace transfer paths now reject .env variants, SSH/AWS credential paths, private keys/certificates, credential/service-account files, secrets manifests, and Harness/Git/dependency internals (.harness, .git, node_modules).
- Added manifest path regression cases. This is a local validation guard; provider-side enumeration must still reject symlinks and special files before producing a manifest.

## 2026-11-16 shared budget enforcement integrated (PR #130)

- Main baseline: `0e2e38d5ea9e5b40d74422abccda4d9173c00b33`. PR #129 merged the SQLite budget reservation store after its initial Windows CI failure exposed concurrent read handles blocking atomic replacement. The fix makes existing-file readers share the cross-process lock; the full matrix passed on the corrected head.
- PR #130 wires shared SQLite reservations into `BudgetGate` and `LLMService`. The coding profile automatically uses `.harness/state.sqlite` per project when hard limits are configured. Shared session/day hard limits reserve before dispatch, settle actual usage, release unused capacity, and fail closed when the store is unavailable.
- Added two-service and two-profile tests that share one database and prove a second call cannot pass a session hard limit while the first call is in flight. Shared usage is available through `statusAsync(sessionId)`; synchronous status remains process-local.
- The legacy `budgets.statePath` cannot be combined with shared reservations yet. Rate-limit windows/concurrency permits and workspace leases are still not migrated. PR #130 CI is pending.
- No local commands were run; GitHub Actions is the test environment under D-117.

---

## 2026-11-16 SQLite budget reservation store started (PR #129)

- Main baseline: `5ebd1156c31c02b62e79f779becbb4ef7dd05dab`. PR #128's SQLite transaction/migration foundation merged; post-merge main CI run #852 passed all 10 jobs.
- PR #129 adds `SQLiteBudgetReservationStore` implementing the shared budget reservation contract: committed usage plus active reservation checks, hard-limit consistency, accepted/rejected idempotency, one-time actual-usage settlement, release, expiry, and bounded cleanup.
- Its independent-process test starts six workers against a hard limit of one and expects exactly one reservation to succeed. PR #129 CI is pending.
- This store is not yet integrated into `Budgets`, `BudgetGate`, or `LLMService`. Existing runtime budget enforcement remains process-local. Shared rate-limit windows, concurrency permits, and workspace leases remain open.
- No local commands were run; GitHub Actions is the test environment under D-117.

---

## 2026-11-16 SQLite shared-state foundation started (PR #128)

- Main baseline: `09ebc945ae27713f8c531bf99c243c484f6281d9`. PR #126's post-merge main CI run #847 passed all 10 jobs; PR #127 documentation reconciliation passed its full 10-job matrix and was merged.
- PR #128 adds `SQLiteDatabase` using sql.js WebAssembly, the existing cross-process file lock, atomic file replacement, and ordered/checksummed migrations. Tests cover read-only planning, migration application, stale plans, checksum drift, rollback, symlink refusal, and independent-process updates.
- This foundation reloads and exports the full database on each write, so it is intended only for bounded coordination metadata. Budget reservations, rate-limit windows/permits, and leases are not yet integrated. Phase 2 is not complete and the old process-local budget behavior remains.
- No local commands were run; PR CI is the test environment under D-117.

---

## 2026-11-16 Vercel output-cap cancellation merged (PR #126)

- PR #126 merged as `4fff23a5a1c3bf6444eeb5fbe898ecd57e843d06` on top of main `54a6619e728a2c84adb950c86ba5be7ba1cae888`.
- PR-head CI run #846 passed all 10 jobs, including Ubuntu/Windows Node 20.19.0/22.12.0 verification, docs/component drift, secrets/dependencies, license inventory, architecture baseline, and `ci-pass`. Post-merge main CI run #847 is pending.
- Vercel now requests one SIGTERM through `Command.kill()` when either stdout or stderr exceeds its independent output cap, then drains until the SDK iterator settles. Fake-client tests verify the request, not live remote termination or SDK-internal buffering.
- Live Vercel S4 acceptance remains open. `COMMAND_TOOL` remains disabled. Stale draft PR #123 was closed as superseded by #126.

---

## 2026-11-16 Vercel output-cap cancellation rebased (PR #126)

- Main baseline: `54a6619e728a2c84adb950c86ba5be7ba1cae888`; post-merge CI run #840 passed all 10 jobs, including all four Ubuntu/Windows Node 20.19.0/22.12.0 verification jobs and `ci-pass`.
- Replacement PR #126 is based on this main commit. It adds a single SIGTERM request through the Vercel SDK command `kill()` when either output stream exceeds its configured cap, fake-client regression coverage, and the benchmark fake method.
- PR #126 CI is pending. Main behavior is unchanged until merge. Fake-client tests do not prove live SDK buffering or remote process-tree termination; S4 remains open and `COMMAND_TOOL` remains disabled.
- Stale draft PR #123 is superseded by #126 and should not be merged.

---

## 2026-11-16 Markdown consolidation and current main status (baseline 46e12e63)

- PR #124 merged as `46e12e6343a76e34a910de447a82a8415644bae8`. It synchronized `STATE.md`, `status.md`, `ROADMAP.md`, `BUILD-PLAN.md`, and the audit checklist; removed superseded `docs/AUDIT-CLOSEOUT.md`; and corrected manifest/recurring-audit references.
- PR #124 CI run #837 (`43868270766`) passed all 10 jobs. Post-merge main CI run #838 (`43868684870`) also passed all 10 jobs, including Ubuntu/Windows Node 20.19.0/22.12.0, documentation drift, dependency/security checks, license inventory, architecture baseline, and `ci-pass`. The acceptance-gates job explicitly does not run live acceptance.
- Main has 72 Markdown files after the first cleanup. This follow-up removes two additional redundant summaries: the obsolete root Vercel patch-status file and the duplicate owner-decision summary. Their current content is covered by the Vercel component guide, `STATE.md`, `ROADMAP.md`, and append-only `decisions.md`.
- Main source `src/bundles/sandbox-vercel/index.ts` does not expose `Command.kill()` and continues draining logs after the output cap. Draft PR #123 proposes SIGTERM at the cap but is unmerged, based on an older main SHA, and has no verified CI result for its corrected head. Live SDK buffer and remote termination behavior remain unverified.

---

## 2026-11-16 current main status (baseline 083b8cc4)

- Current main: `083b8cc4be503dade5acd32fcb5b8eda48cc2a24`. Main CI run #835 (`43758536354`) completed successfully with 10/10 jobs. CI acceptance-gates status does not constitute live Vercel/model acceptance.
- PR #113 merged retrieval collection ownership checks, owner-aware collection resets, and safer per-file replacement ordering. PR #114 made `ci-pass` require every mandatory job to succeed and expanded `npm audit` to include development dependencies.
- PRs #115-117 bounded outstanding session-log appends, semantic-memory operations, and persistent episodic writes. Session-log queue entries are released after completion and its sequence cache is capped at 256 sessions.
- PR #118 disabled host-generated-code execution, host-backed retrieval smoke, and arbitrary host command execution under D-117. `AGENTS.md` now directs repository checks to GitHub Actions and does not direct agents to use the disabled host runner.
- PR #119 added incremental bounded serialization for plain object/array tool results, with character, node, and depth limits. It avoids invoking arbitrary custom serializers for unsupported objects.
- PR #120 reconciled the audit checklist, state, roadmap, and architecture documentation with merged main.
- PR #121 added `reindexBatchSize` (default 64) and performs semantic embedding/vector upserts in batches. CI run #43757666162 measured 2,000 facts, 32 embedding requests, and 32 vector upserts (31 x 64, one x 16). p50 reindex time was 193.104 ms; p50 observed RSS delta was 1,941,504 bytes, with a 67,715,072-byte maximum across three samples. The complete fact array is still loaded and reindex is not resumable.
- PR #122 synchronized audit state after #121. The current main baseline and successful run #835 supersede the earlier in-progress CI references in this status history.
- PR-head CI passed for #113 (`43632476855`), #114 (`43632866040`), #115 (`43754058474`), #116 (`43754660989`), #117 (`43755063045`), #118 (`43755514677`), and #119 (`43756237948`). PRs #120-122 are merged. Current main CI run #835 (`43758536354`) passed all 10 jobs.
- Vercel adapter output capture on main uses the SDK async logs iterator with bounded per-stream UTF-8 buffers. It still drains after reaching the cap; draft PR #123 proposes SIGTERM at the cap. Its corrected head has no verified CI result yet, and live SDK internal-buffer/remote termination behavior remains unverified. No live Vercel execution is claimed.
- Remaining architecture work: SQLite shared transactional state; task-scoped workspace lifecycle/transfer/result synchronization; indexed episodic duplicate lookup and full-history scan reduction; durable-history paging and searchable-memory quotas; bounded indexing for large files; semantic fact-array paging/checkpoints; cross-process reservations; and the incomplete file-by-file audit.
- D-110/D-117/D-118/D-119 remain binding. `COMMAND_TOOL` remains disabled.

---

## 2026-11-14 open-item closeout pass (main baseline 74ae26a)

- Implemented bounded Vercel output collection using the SDK detached-command logs async iterator. The adapter no longer calls stdout()/stderr() methods that collect full strings. It retains at most the configured byte limit per stream, does not split UTF-8 code points, and marks truncation.
- Added fake-client tests for independent stdout/stderr limits and UTF-8 boundaries. Focused provider suite: 14 passed.
- Reran the full Linux suite: 57 files passed, 2 skipped; 1,179 tests passed, 106 skipped.
- Reran typecheck/lint, docs generation/check (73 Markdown files), secret scan, production dependency audit (0 vulnerabilities), license inventory (272 entries), and diff whitespace check. All passed.
- Reran architecture baselines on Node 22.23.5 / Linux x64 / 2 vCPUs. Session append at 100k events p50 120.151 ms / p95 125.015 ms; episode duplicate check p50 329.936 ms / p95 348.579 ms; selective query p50 183.223 ms / p95 192.947 ms. Retrieval indexing: 1,740 chunks p50 548.634 ms / p95 617.717 ms. Semantic reindex: 2,000 facts with 64-item embedding batches. Output stream fake: 8m chars per stream p50 25.761 ms / p95 38.410 ms; retained output 100,038 bytes including marker.
- Cross-process SQLite reservation acceptance is NOT complete. There is no SQLite provider/runtime on this baseline. The existing independent-process benchmark is a negative control showing oversubscription (2/4/8 processes admit 2/4/8 reservations at hard limit 1).
- Task-scoped workspace acceptance is NOT complete. Only type contracts/design rules exist; lifecycle, capability enforcement, workspace transfer, result synchronization, and crash recovery are not implemented. COMMAND_TOOL remains disabled.
- Live Vercel acceptance is NOT run. No VERCEL_TOKEN / VERCEL_TEAM_ID / VERCEL_PROJECT_ID are present in this sandbox, and its network allow-list excludes Vercel hosts. No egress consent or allow-list changes were made.
- PR #106 head 305d2e5 passed CI run #784 on Ubuntu and Windows with Node 20.19.0 and 22.12.0. The run passed typecheck, lint, full tests, architecture benchmarks, docs/component drift, secrets/dependencies, license inventory, and ci-pass. The separate Vercel deployment status failed due its deployment rate limit; it is not a test failure.
- Performance baseline documentation was reconciled to main 74ae26a and current measurements. Full file-by-file audit remains open and was excluded from this pass.

## 2026-11-14 post-PR-100 audit continuation

- PR #100 merged to main as `41ca36359b6502c986fd41924cbc6b1d643b1077`.
- Post-merge CI run #761 passed all jobs, including `ci-pass`, typecheck, lint, full tests, docs/component drift, secrets/dependencies, license inventory, architecture benchmarks, and Ubuntu/Windows on Node 20.19.0 and 22.12.0.
- Current repository inventory: 352 tracked files; 214 files under `src/`, `test/`, and `scripts/`. The complete file-by-file and cross-folder audit is still in progress.
- Reconfirmed AUD-007 and AUD-008: session-log append and episodic duplicate/query paths still scan/load full histories.
- AUD-021 and AUD-035 are fixed in main and have regression coverage. Their older open statuses in the audit register are being corrected.
- AUD-048: session-log parent symlink redirection is fixed in PR #101; its prior head passed CI run #763.
- AUD-049: compaction ledger reads/writes were vulnerable to symlink redirection through a predictable temporary filename. The updated PR #101 adds no-follow reads, parent checks, random exclusive temp files, and three regression tests; fresh CI is pending.
- No live Vercel acceptance, cloud workspace transfer, or bounded SDK streaming is claimed. D-110/D-117/D-118 remain binding.

The next audit pass continues with retrieval, embeddings/vector storage, orchestration, policy, tools, CLI, scripts, tests, and cross-folder call paths.

---

## 2026-11-14 documentation consolidation baseline

This entry is the current session status. Earlier dated entries below are retained as historical records and must not be treated as current instructions where they conflict with the latest decisions.

- The documentation consolidation baseline was main commit `81d7bf837254b8526b60aa240d6a31923647a890`. The separate codebase audit remains in progress on PR #92.
- D-117 authorizes command execution only through an explicitly selected remote cloud sandbox. D-110 still permanently holds Docker/WSL/Crabbox S0 and prohibits host execution.
- D-118 selects Vercel Sandbox as the first cloud provider. Its adapter is implemented with fake-client tests, but no project workspace transfer, result synchronization, lifecycle audit, CLI/profile registration, or live end-to-end acceptance is complete. `COMMAND_TOOL` remains disabled.
- Audit branch CI run `43516548037` passed on commit `30401b9267fbf5e2578b752f61ba802a2e1dba1c`, including Windows/Ubuntu, typecheck, lint, tests, docs drift, secret scan, dependency audit, and license inventory. A scoped override pins nested Zod to 4.6.7. Later documentation-only audit commits are being rechecked; main is unchanged until PR #92 merges.
- S4 is open as cloud-only acceptance, not passed. S6 and S7 remain open/reconciliation-required. S0 is permanently held; S1 is deferred. S5 and distribution are out of scope.
- GitHub reports branch protection disabled. Owner action remains required to protect `main` and require `ci-pass`.

The ordered next actions are in [docs/BUILD-PLAN.md](BUILD-PLAN.md). The full scope and exit criteria are in [docs/ROADMAP.md](ROADMAP.md), and the single current state table is [docs/STATE.md](STATE.md).

---
 (PR #182)

- `maxPendingOperations` now has a hard maximum of 4096, bounding queued semantic work even when callers override the default.
- `reindexBatchSize` now has a hard maximum of 1000, bounding each embedding/vector-upsert batch.
- Added configuration regression tests for values above both ceilings and synchronized component docs.

## 2026-11-21 bounded semantic sidecar metadata (PR #181)

- Rebuild writes only active semantic facts to the disposable index sidecar, preserving insertion order and source byte ranges, without first writing every historical row to a temporary file.
- Normal updates/deletions compact the sidecar when it exceeds max(64 KiB, active fact count × 256 bytes).
- The authoritative append-only semantic event log is never truncated or rewritten.
- Added tests for 1,200 replacements of one fact and for delete/reinsert ordering after a sidecar rebuild; both verify that history remains intact while sidecar size stays bounded.

## 2026-11-21 shared secret-path policy for workspace transfer (PR #179)

- Moved the existing model-facing secret-path matcher into src/architecture/secret-paths.ts and reused it from both tools-local and workspace transfer validation.
- Workspace transfer paths now reject .env variants, SSH/AWS credential paths, private keys/certificates, credential/service-account files, secrets manifests, and Harness/Git/dependency internals (.harness, .git, node_modules).
- Added manifest path regression cases. This is a local validation guard; provider-side enumeration must still reject symlinks and special files before producing a manifest.
## 2026-11-21 bounded retrieval-rank index preparation (PR #177)

- Added configurable and hard-capped limits for raw file paths, total source bytes, line count, per-file chunk count, total prepared chunks, and prepared UTF-8 chunk bytes.
- Chunk generation enforces count and byte budgets incrementally rather than building unbounded chunk arrays first.
- retrieval-rank rejects truncated ripgrep file listings and over-budget index batches before vector-store mutation. Excessive line counts are rejected before creating the line array; search skips files exceeding per-file chunk limits.
- Added regression tests for hard ceilings, source/list/chunk budgets, line-count rejection, and no vector-store open on preparation-limit failures.
- This bounds retrieval-rank preparation only. Semantic reindex metadata scans, other prepared chunk lists, and measured large-store/large-file memory remain open.

## 2026-11-21 shared secret-path policy for workspace transfer (PR #178)

- Moved the existing model-facing secret-path matcher into src/architecture/secret-paths.ts and reused it from both tools-local and workspace transfer validation.
- Workspace transfer paths now reject .env variants, SSH/AWS credential paths, private keys/certificates, credential/service-account files, secrets manifests, and Harness/Git/dependency internals (.harness, .git, node_modules).
- Added manifest path regression cases. This is a local validation guard; provider-side enumeration must still reject symlinks and special files before producing a manifest.

## 2026-11-16 shared budget enforcement integrated (PR #130)

- Main baseline: `0e2e38d5ea9e5b40d74422abccda4d9173c00b33`. PR #129 merged the SQLite budget reservation store after its initial Windows CI failure exposed concurrent read handles blocking atomic replacement. The fix makes existing-file readers share the cross-process lock; the full matrix passed on the corrected head.
- PR #130 wires shared SQLite reservations into `BudgetGate` and `LLMService`. The coding profile automatically uses `.harness/state.sqlite` per project when hard limits are configured. Shared session/day hard limits reserve before dispatch, settle actual usage, release unused capacity, and fail closed when the store is unavailable.
- Added two-service and two-profile tests that share one database and prove a second call cannot pass a session hard limit while the first call is in flight. Shared usage is available through `statusAsync(sessionId)`; synchronous status remains process-local.
- The legacy `budgets.statePath` cannot be combined with shared reservations yet. Rate-limit windows/concurrency permits and workspace leases are still not migrated. PR #130 CI is pending.
- No local commands were run; GitHub Actions is the test environment under D-117.

---

## 2026-11-16 SQLite budget reservation store started (PR #129)

- Main baseline: `5ebd1156c31c02b62e79f779becbb4ef7dd05dab`. PR #128's SQLite transaction/migration foundation merged; post-merge main CI run #852 passed all 10 jobs.
- PR #129 adds `SQLiteBudgetReservationStore` implementing the shared budget reservation contract: committed usage plus active reservation checks, hard-limit consistency, accepted/rejected idempotency, one-time actual-usage settlement, release, expiry, and bounded cleanup.
- Its independent-process test starts six workers against a hard limit of one and expects exactly one reservation to succeed. PR #129 CI is pending.
- This store is not yet integrated into `Budgets`, `BudgetGate`, or `LLMService`. Existing runtime budget enforcement remains process-local. Shared rate-limit windows, concurrency permits, and workspace leases remain open.
- No local commands were run; GitHub Actions is the test environment under D-117.

---

## 2026-11-16 SQLite shared-state foundation started (PR #128)

- Main baseline: `09ebc945ae27713f8c531bf99c243c484f6281d9`. PR #126's post-merge main CI run #847 passed all 10 jobs; PR #127 documentation reconciliation passed its full 10-job matrix and was merged.
- PR #128 adds `SQLiteDatabase` using sql.js WebAssembly, the existing cross-process file lock, atomic file replacement, and ordered/checksummed migrations. Tests cover read-only planning, migration application, stale plans, checksum drift, rollback, symlink refusal, and independent-process updates.
- This foundation reloads and exports the full database on each write, so it is intended only for bounded coordination metadata. Budget reservations, rate-limit windows/permits, and leases are not yet integrated. Phase 2 is not complete and the old process-local budget behavior remains.
- No local commands were run; PR CI is the test environment under D-117.

---

## 2026-11-16 Vercel output-cap cancellation merged (PR #126)

- PR #126 merged as `4fff23a5a1c3bf6444eeb5fbe898ecd57e843d06` on top of main `54a6619e728a2c84adb950c86ba5be7ba1cae888`.
- PR-head CI run #846 passed all 10 jobs, including Ubuntu/Windows Node 20.19.0/22.12.0 verification, docs/component drift, secrets/dependencies, license inventory, architecture baseline, and `ci-pass`. Post-merge main CI run #847 is pending.
- Vercel now requests one SIGTERM through `Command.kill()` when either stdout or stderr exceeds its independent output cap, then drains until the SDK iterator settles. Fake-client tests verify the request, not live remote termination or SDK-internal buffering.
- Live Vercel S4 acceptance remains open. `COMMAND_TOOL` remains disabled. Stale draft PR #123 was closed as superseded by #126.

---

## 2026-11-16 Vercel output-cap cancellation rebased (PR #126)

- Main baseline: `54a6619e728a2c84adb950c86ba5be7ba1cae888`; post-merge CI run #840 passed all 10 jobs, including all four Ubuntu/Windows Node 20.19.0/22.12.0 verification jobs and `ci-pass`.
- Replacement PR #126 is based on this main commit. It adds a single SIGTERM request through the Vercel SDK command `kill()` when either output stream exceeds its configured cap, fake-client regression coverage, and the benchmark fake method.
- PR #126 CI is pending. Main behavior is unchanged until merge. Fake-client tests do not prove live SDK buffering or remote process-tree termination; S4 remains open and `COMMAND_TOOL` remains disabled.
- Stale draft PR #123 is superseded by #126 and should not be merged.

---

## 2026-11-16 Markdown consolidation and current main status (baseline 46e12e63)

- PR #124 merged as `46e12e6343a76e34a910de447a82a8415644bae8`. It synchronized `STATE.md`, `status.md`, `ROADMAP.md`, `BUILD-PLAN.md`, and the audit checklist; removed superseded `docs/AUDIT-CLOSEOUT.md`; and corrected manifest/recurring-audit references.
- PR #124 CI run #837 (`43868270766`) passed all 10 jobs. Post-merge main CI run #838 (`43868684870`) also passed all 10 jobs, including Ubuntu/Windows Node 20.19.0/22.12.0, documentation drift, dependency/security checks, license inventory, architecture baseline, and `ci-pass`. The acceptance-gates job explicitly does not run live acceptance.
- Main has 72 Markdown files after the first cleanup. This follow-up removes two additional redundant summaries: the obsolete root Vercel patch-status file and the duplicate owner-decision summary. Their current content is covered by the Vercel component guide, `STATE.md`, `ROADMAP.md`, and append-only `decisions.md`.
- Main source `src/bundles/sandbox-vercel/index.ts` does not expose `Command.kill()` and continues draining logs after the output cap. Draft PR #123 proposes SIGTERM at the cap but is unmerged, based on an older main SHA, and has no verified CI result for its corrected head. Live SDK buffer and remote termination behavior remain unverified.

---

## 2026-11-16 current main status (baseline 083b8cc4)

- Current main: `083b8cc4be503dade5acd32fcb5b8eda48cc2a24`. Main CI run #835 (`43758536354`) completed successfully with 10/10 jobs. CI acceptance-gates status does not constitute live Vercel/model acceptance.
- PR #113 merged retrieval collection ownership checks, owner-aware collection resets, and safer per-file replacement ordering. PR #114 made `ci-pass` require every mandatory job to succeed and expanded `npm audit` to include development dependencies.
- PRs #115-117 bounded outstanding session-log appends, semantic-memory operations, and persistent episodic writes. Session-log queue entries are released after completion and its sequence cache is capped at 256 sessions.
- PR #118 disabled host-generated-code execution, host-backed retrieval smoke, and arbitrary host command execution under D-117. `AGENTS.md` now directs repository checks to GitHub Actions and does not direct agents to use the disabled host runner.
- PR #119 added incremental bounded serialization for plain object/array tool results, with character, node, and depth limits. It avoids invoking arbitrary custom serializers for unsupported objects.
- PR #120 reconciled the audit checklist, state, roadmap, and architecture documentation with merged main.
- PR #121 added `reindexBatchSize` (default 64) and performs semantic embedding/vector upserts in batches. CI run #43757666162 measured 2,000 facts, 32 embedding requests, and 32 vector upserts (31 x 64, one x 16). p50 reindex time was 193.104 ms; p50 observed RSS delta was 1,941,504 bytes, with a 67,715,072-byte maximum across three samples. The complete fact array is still loaded and reindex is not resumable.
- PR #122 synchronized audit state after #121. The current main baseline and successful run #835 supersede the earlier in-progress CI references in this status history.
- PR-head CI passed for #113 (`43632476855`), #114 (`43632866040`), #115 (`43754058474`), #116 (`43754660989`), #117 (`43755063045`), #118 (`43755514677`), and #119 (`43756237948`). PRs #120-122 are merged. Current main CI run #835 (`43758536354`) passed all 10 jobs.
- Vercel adapter output capture on main uses the SDK async logs iterator with bounded per-stream UTF-8 buffers. It still drains after reaching the cap; draft PR #123 proposes SIGTERM at the cap. Its corrected head has no verified CI result yet, and live SDK internal-buffer/remote termination behavior remains unverified. No live Vercel execution is claimed.
- Remaining architecture work: SQLite shared transactional state; task-scoped workspace lifecycle/transfer/result synchronization; indexed episodic duplicate lookup and full-history scan reduction; durable-history paging and searchable-memory quotas; bounded indexing for large files; semantic fact-array paging/checkpoints; cross-process reservations; and the incomplete file-by-file audit.
- D-110/D-117/D-118/D-119 remain binding. `COMMAND_TOOL` remains disabled.

---

## 2026-11-14 open-item closeout pass (main baseline 74ae26a)

- Implemented bounded Vercel output collection using the SDK detached-command logs async iterator. The adapter no longer calls stdout()/stderr() methods that collect full strings. It retains at most the configured byte limit per stream, does not split UTF-8 code points, and marks truncation.
- Added fake-client tests for independent stdout/stderr limits and UTF-8 boundaries. Focused provider suite: 14 passed.
- Reran the full Linux suite: 57 files passed, 2 skipped; 1,179 tests passed, 106 skipped.
- Reran typecheck/lint, docs generation/check (73 Markdown files), secret scan, production dependency audit (0 vulnerabilities), license inventory (272 entries), and diff whitespace check. All passed.
- Reran architecture baselines on Node 22.23.5 / Linux x64 / 2 vCPUs. Session append at 100k events p50 120.151 ms / p95 125.015 ms; episode duplicate check p50 329.936 ms / p95 348.579 ms; selective query p50 183.223 ms / p95 192.947 ms. Retrieval indexing: 1,740 chunks p50 548.634 ms / p95 617.717 ms. Semantic reindex: 2,000 facts with 64-item embedding batches. Output stream fake: 8m chars per stream p50 25.761 ms / p95 38.410 ms; retained output 100,038 bytes including marker.
- Cross-process SQLite reservation acceptance is NOT complete. There is no SQLite provider/runtime on this baseline. The existing independent-process benchmark is a negative control showing oversubscription (2/4/8 processes admit 2/4/8 reservations at hard limit 1).
- Task-scoped workspace acceptance is NOT complete. Only type contracts/design rules exist; lifecycle, capability enforcement, workspace transfer, result synchronization, and crash recovery are not implemented. COMMAND_TOOL remains disabled.
- Live Vercel acceptance is NOT run. No VERCEL_TOKEN / VERCEL_TEAM_ID / VERCEL_PROJECT_ID are present in this sandbox, and its network allow-list excludes Vercel hosts. No egress consent or allow-list changes were made.
- PR #106 head 305d2e5 passed CI run #784 on Ubuntu and Windows with Node 20.19.0 and 22.12.0. The run passed typecheck, lint, full tests, architecture benchmarks, docs/component drift, secrets/dependencies, license inventory, and ci-pass. The separate Vercel deployment status failed due its deployment rate limit; it is not a test failure.
- Performance baseline documentation was reconciled to main 74ae26a and current measurements. Full file-by-file audit remains open and was excluded from this pass.

## 2026-11-14 post-PR-100 audit continuation

- PR #100 merged to main as `41ca36359b6502c986fd41924cbc6b1d643b1077`.
- Post-merge CI run #761 passed all jobs, including `ci-pass`, typecheck, lint, full tests, docs/component drift, secrets/dependencies, license inventory, architecture benchmarks, and Ubuntu/Windows on Node 20.19.0 and 22.12.0.
- Current repository inventory: 352 tracked files; 214 files under `src/`, `test/`, and `scripts/`. The complete file-by-file and cross-folder audit is still in progress.
- Reconfirmed AUD-007 and AUD-008: session-log append and episodic duplicate/query paths still scan/load full histories.
- AUD-021 and AUD-035 are fixed in main and have regression coverage. Their older open statuses in the audit register are being corrected.
- AUD-048: session-log parent symlink redirection is fixed in PR #101; its prior head passed CI run #763.
- AUD-049: compaction ledger reads/writes were vulnerable to symlink redirection through a predictable temporary filename. The updated PR #101 adds no-follow reads, parent checks, random exclusive temp files, and three regression tests; fresh CI is pending.
- No live Vercel acceptance, cloud workspace transfer, or bounded SDK streaming is claimed. D-110/D-117/D-118 remain binding.

The next audit pass continues with retrieval, embeddings/vector storage, orchestration, policy, tools, CLI, scripts, tests, and cross-folder call paths.

---

## 2026-11-14 documentation consolidation baseline

This entry is the current session status. Earlier dated entries below are retained as historical records and must not be treated as current instructions where they conflict with the latest decisions.

- The documentation consolidation baseline was main commit `81d7bf837254b8526b60aa240d6a31923647a890`. The separate codebase audit remains in progress on PR #92.
- D-117 authorizes command execution only through an explicitly selected remote cloud sandbox. D-110 still permanently holds Docker/WSL/Crabbox S0 and prohibits host execution.
- D-118 selects Vercel Sandbox as the first cloud provider. Its adapter is implemented with fake-client tests, but no project workspace transfer, result synchronization, lifecycle audit, CLI/profile registration, or live end-to-end acceptance is complete. `COMMAND_TOOL` remains disabled.
- Audit branch CI run `43516548037` passed on commit `30401b9267fbf5e2578b752f61ba802a2e1dba1c`, including Windows/Ubuntu, typecheck, lint, tests, docs drift, secret scan, dependency audit, and license inventory. A scoped override pins nested Zod to 4.6.7. Later documentation-only audit commits are being rechecked; main is unchanged until PR #92 merges.
- S4 is open as cloud-only acceptance, not passed. S6 and S7 remain open/reconciliation-required. S0 is permanently held; S1 is deferred. S5 and distribution are out of scope.
- GitHub reports branch protection disabled. Owner action remains required to protect `main` and require `ci-pass`.

The ordered next actions are in [docs/BUILD-PLAN.md](BUILD-PLAN.md). The full scope and exit criteria are in [docs/ROADMAP.md](ROADMAP.md), and the single current state table is [docs/STATE.md](STATE.md).

---

## 2026-12-02 D-118 lifecycle audit

- Confirmed the lifecycle is still non-compliant: task creation requests `persistent:true`; the shared named inspect/resume helper is used by enumeration, change collection, changed-file reads, snapshot reads, snapshot creation, and command execution; recovery independently inspects/resumes/re-tags by name; close inspects/deletes by name.
- Do not flip the persistent flag alone. The replacement must restore the current committed checkpoint into a fresh uniquely named `persistent:false` sandbox for each operation, verify scope and deny-all policy, then clean up that exact ephemeral resource. Recovery must adopt the checkpoint under the new fence without retrieving the old named sandbox.
- Mutation must retain the previous checkpoint until the new snapshot, validated manifest, and fenced generation CAS are committed. Test crash windows, concurrent access, stale-fence cleanup, missing/expired/corrupt checkpoint, recovery retry, and cleanup failure.
- Audit only. No code changes, local tests/typecheck, Actions verification, or live Vercel calls in this step. Live acceptance remains deferred; keep `COMMAND_TOOL` disabled.

## 2026-12-02 Snapshot-reader identity helper correction

- DBG-196 fixed two referenced but undefined provider symbols: `snapshotReaderScopeDigest()` and `assertSnapshotReaderScope()`. The digest binds workspace/project/task/session and the exact snapshot ID; the assertion binds unique reader name, provider, digest, owner, lease, and fence.
- Static source check confirms both definitions and use sites are present. No local typecheck/tests or live Vercel calls were run. Fresh CI is still required.


## 2026-12-02 PR #218 duplicate binding correction

- DBG-197: removed the unused imported `canonicalWorkspacePath` binding from `workspace.ts`. The module also declares its own local validator with that name, creating a TypeScript duplicate identifier. The local validator and behavior were preserved.
- Commit: `7bf52b521aee792b3d05af2ce41f811f6ffb09f6`.
- Status: source correction only. No local typecheck/tests were run; fresh Actions CI is required. The D-118 ephemeral sandbox lifecycle redesign remains open. Live Vercel testing remains deferred; `COMMAND_TOOL` remains disabled.


## 2026-12-02 PR #218 ephemeral cleanup discovery

- DBG-198: verified that the pinned `@vercel/sandbox@3.9.1` SDK exposes paginated `Sandbox.list()` with a single-tag filter. The current injected `VercelWorkspaceClient` exposes only create/get, so it cannot discover orphaned uniquely named ephemeral resources after a process crash.
- Planned correction: add narrowly scoped provider-tag discovery, then validate complete owner/workspace/task/session/lease/fence tags and ephemeral-name scope before cleanup. Fail closed on incomplete pagination, malformed/foreign resources, or cleanup uncertainty. Preserve snapshots referenced by the durable checkpoint.
- Evidence: Vercel SDK v3.9.1 source and changelog. No code changed and no local tests/typecheck or live Vercel calls were run. Live acceptance remains deferred; `COMMAND_TOOL` remains disabled.


## 2026-12-02 PR #218 workspace resource discovery and close cleanup

- DBG-199: added `VercelWorkspaceClient.list()` backed by the SDK's paginated `Sandbox.list()`, filtered by `harness_provider`.
- `close()` consumes the complete listing and deletes only exact stable-scope + owner + lease + fence matches (or the supported legacy canonical-name identity). Deletion uses `deleteOrphanSnapshots: false` to preserve checkpoint-referenced snapshots. Incomplete listings or conflicting matching tags return unconfirmed cleanup.
- Fake client/test updated for async-iterable listing and snapshot-preserving close behavior.
- This is not the complete D-118 redesign: persistent named sandboxes and named get/resume remain in ordinary operations; ephemeral operation/snapshot-reader crash cleanup remains open.
- No local tests/typecheck or live Vercel calls were run. Live acceptance remains deferred; `COMMAND_TOOL` remains disabled.



## 2026-12-02 PR #218 cleanup ownership correction (DBG-199)

- Added stable `harness_workspace_scope` to every task workspace and reader tag set, so snapshot-reader-specific `harness_scope` digests do not hide crash-orphaned readers from close-time discovery.
- Close now requires exact workspace scope, owner, lease and fencing token, and an allowed provider-generated name (workspace, `hwsr-` reader, or checkpoint reader). Unknown names or conflicting tags fail closed.
- Cleanup continues to preserve immutable snapshots with `deleteOrphanSnapshots: false`.
- Added regression assertion for the stable scope tag. Implementation/test evidence is source-level only; local tests/typecheck and fresh Actions CI remain pending. Live Vercel acceptance is deferred and `COMMAND_TOOL` remains disabled.


## 2026-12-02 PR #218 checkpoint-based recovery and command execution

- DBG-200: recovery now validates the durable checkpoint and manifest, restores the checkpoint into a unique non-persistent deny-all reader under the new lease/fence, validates the isolated workspace root, and deletes the reader without deleting snapshots. It no longer calls named sandbox get/resume or retags the previous sandbox.
- Command execution now starts from a unique non-persistent deny-all sandbox restored from the active durable checkpoint, validates exact fence tags and workspace root, snapshots command output, then deletes the operation VM while preserving the snapshot. The existing manifest validation and generation CAS remain the commit boundary.
- Regression test asserts exact checkpoint restore source, non-persistence, deny-all, cleanup, no named get(), and execution restore from the committed checkpoint.
- Remaining D-118: creation, enumeration, snapshot collection, diff collection, changed-file paths and some helper paths still use persistent named workspace lifecycle. Crash-orphan reconciliation for operation readers remains to be completed.
- No local tests/typecheck or live Vercel calls were run. Fresh Actions CI required. Live acceptance deferred; `COMMAND_TOOL` disabled.


## 2026-12-02 PR #218 ephemeral workspace lifecycle continuation

- DBG-201: initial creation now uses a unique non-persistent deny-all sandbox, publishes generation-1 manifest/checkpoint, then deletes the VM while preserving its snapshot.
- Enumeration, snapshot creation/hash collection, diff collection and changed-file reads now restore the current durable checkpoint into unique non-persistent operation sandboxes and delete the VM after use. The normal lifecycle no longer calls named `Sandbox.get()` or resumes a persistent sandbox.
- Removed the obsolete named-resume/fence helpers and removed the SDK adapter's `Sandbox.get()` dependency. Updated lifecycle tests for ephemeral creation and cleanup.
- Remaining D-118: crash-orphan reconciliation for operation sandboxes/readers; exact-scope close cleanup; validated snapshot upload, conflict-safe atomic apply, staging cleanup/restart recovery, full security/performance audit.
- No local tests/typecheck or live Vercel calls were run. Fresh Actions CI required. Live acceptance deferred; `COMMAND_TOOL` disabled.


## 2026-12-02 PR #218 crash-orphan reconciliation (loop 13)

- DBG-202: close-time provider-tag discovery now recognizes ephemeral checkpoint-operation sandbox names in addition to snapshot readers and the canonical workspace resource.
- Cleanup still requires exact stable workspace scope, owner, lease, and fencing token. It preserves immutable snapshots with `deleteOrphanSnapshots: false` and fails closed on conflicting ownership tags or unknown names.
- Added a regression fixture that simulates an operation sandbox left behind by a process crash and verifies exact-fence cleanup.
- Stale-fence resources are deliberately not deleted by guessing: they remain unconfirmed for explicit reconciliation under their recorded lease identity.
- No local tests/typecheck or live Vercel calls were run. Fresh Actions CI required. Live acceptance deferred; `COMMAND_TOOL` disabled.


## 2026-12-02 loop 14: validated snapshot upload

- Added a manifest-validated Vercel upload path with exact workspace/task/session/fence checks and write/list/collect authorization.
- Files stream into private staging with contiguous offsets, bounded chunks, exact byte counts, and SHA-256 verification. Guest installation uses no-follow directory descriptors and rename, and preserves manifest file modes.
- Re-enumerates and rehashes the installed tree; persists the immutable snapshot manifest and advances the durable checkpoint only after exact manifest comparison.
- Full snapshot import is deliberately restricted to an empty checkpoint. Failed uploads operate only in a disposable restore and do not advance the prior checkpoint. Incremental updates are handled by loop 15.
- Added guest and provider regression tests. No local tests/typecheck or live Vercel calls were run; fresh Actions CI is pending. Live acceptance deferred; `COMMAND_TOOL` disabled.


## 2026-12-02 loop 15: conflict-safe atomic apply

- Added `applyChanges()` against the exact current checkpoint. Validates ordered unique paths, base manifest and hashes, capability scope, quotas, parent/file collisions, and case-fold collisions.
- Re-enumerates and hashes the current base before mutation. Create, modify, and delete operations each use guest-side no-follow checks; creates use atomic no-overwrite link publication, modifications recheck the base digest, and deletes recheck digest and file identity.
- Changes run in a disposable restore. The final file set and hashes are verified, snapshotted, persisted, and published only with checkpoint generation CAS. Conflicts do not mutate the durable checkpoint; failures discard the operation VM.
- Added provider success/conflict tests and guest delete/install tests. No local tests/typecheck or live Vercel calls were run; fresh Actions CI is pending. Live acceptance deferred; `COMMAND_TOOL` disabled.

## 2026-12-01 snapshot restore/retention investigation

- Confirmed a design blocker before provider transfer integration: the current provider retains one snapshot and deletes evicted snapshots, while durable snapshot manifests may need older snapshots. The SDK client interface also does not expose creation from a specific snapshot.
- Upstream SDK docs describe snapshot-source creation, `currentSnapshotId` rollback, `Snapshot.get`, and configurable retention. A safe implementation must pair bounded retention with metadata quotas and cleanup, then test expired/evicted snapshots. See DBG-181. No live Vercel calls were made.

## 2026-12-01 PR #217 path-policy consistency follow-up

- Found that streaming metadata enumeration accepted ASCII control characters that the guest byte reader rejects. Both the streaming parser and filesystem-tree helper now reject U+0000-U+001F and U+007F. Regression cases cover newline, tab, and DEL in the streaming path and newline in the helper.
- Commits: `dbf9df7` (parser), `5b3036f` and `2d190db` (tests). Full CI for this follow-up is pending. No local commands or live Vercel calls were run.

## 2026-12-02 PR #218 provider CI correction
- Historical run #1713 exposed provider snapshot helper, reader option, path-validator, nested callback, and fake-client typing errors. The provider and test fixture corrections are committed; follow-up lint also removed obsolete helpers and an unused test binding.
- The current follow-up run #1715 has passed Ubuntu Node 20 typecheck. Remaining platform tests and lint are pending. The generated component inventory remains stale, so the docs job is still failing.
- No local commands or live Vercel calls were run. Keep live acceptance deferred and COMMAND_TOOL disabled.
