# Historical desktop-shell benchmark toolkit

> Desktop application work is out of scope for the current sample prototype under D-115. This folder is retained as a measurement experiment only; do not treat it as an active roadmap item. See [STATE.md](../../../docs/STATE.md).

---

# Electron vs Tauri measurement (1B.4, D-025)

**Nothing here is measured yet.** D-025's historical measurement plan requires both to be measured before either is chosen - a number typed in by
me, on hardware I don't have, would be exactly the kind of fabricated
claim this project's `docs/decisions.md` repeatedly refuses to make
elsewhere (D-020, D-037, D-041). This folder retains the historical measurement design; its host-execution scripts are disabled under D-117.

## What "measured" means here

For each shell (Electron, Tauri), three numbers, from a build that does
nothing but display a static "hello" screen - not the real app, since the
point is measuring the shell's own overhead before any of this project's
logic is added:

1. **Installer size** - the packaged installer file, in MB.
2. **Cold start** - wall-clock time from launching the installed app to
   its window becoming visible, averaged over 5 runs, machine otherwise
   idle.
3. **Idle memory with the core running** - the shell's own process
   working-set memory, several seconds after startup with nothing
   happening, while `npm run harness -- run ...` (or an equivalent script
   running the Node core) is also running alongside it - this is the
   number that actually matters for the 8 GB budget, not the shell alone.

## Execution status under D-117

These scripts are **disabled**. They previously built and launched Electron/Tauri applications and invoked host tools such as npm, npx, Cargo, and PowerShell on the Windows host. D-117 prohibits host command execution and local fallback. Both entrypoints now contain only a fail-closed guard. The shared helper retains only that guard and a pure process-tree aggregation function for caller-supplied snapshots; all host command, app-launch, PowerShell, and filesystem build helpers have been removed.

Do not run these benchmarks on a developer machine. If desktop measurements are reopened, the workflow must be redesigned to execute inside an explicitly selected remote cloud sandbox and must satisfy the separate platform requirements there. Until then, the historical measurement plan below is documentation only, not runnable instructions.

## What was actually verified, and what wasn't (D-045)

This toolkit was written in a sandbox with no Windows, no Rust toolchain,
and a network allowlist that blocks both Electron's binary download and
Rust's own installer host - confirmed by hand, not assumed. So:

**Verified for real, in that sandbox:**
- `measure-lib.mjs`'s file-tree walk (`findFirst`, distinguishing an
  installer under `out/make/` from the packaged app exe next to it),
  `fileSizeMB`, and `appendResultRow`'s CSV writing (including quoting) -
  exercised against a fake directory tree built to mirror Electron
  Forge's real output layout.
- The cold-start timer (`coldStartOnce`) - exercised against a fake "app"
  (a plain Node script that writes the marker file after a deliberate
  300 ms delay) and confirmed it measures close to that delay.
- The Windows `tasklist /FO CSV` parsing in `workingSetMB` - exercised
  against sample output shaped like a real multi-process Electron app,
  confirmed it sums every matching process and ignores others.
- `create-electron-app`'s scaffold step actually runs (it's an npm
  package, not a native binary) - confirmed by running it.

**Not verified at all:**
- Everything from `npm run make` / `npm run tauri build` onward: the
  actual Electron/Tauri builds, both regex-based source patches (finding
  `mainWindow.loadFile(...)` in Electron's `main.js`; finding
  `tauri::Builder::default()` in Tauri's `lib.rs`/`main.rs`), and whether
  the resulting apps actually launch and hit their marker.
- Whether `create-tauri-app`'s CLI flags (`--yes --template vanilla
  --manager npm`) are still correct for whatever version resolves as
  "latest" when you run this - Tauri's scaffolder has changed its
  flags across major versions before.

If a script fails, the error is more likely a real bug in that
unverified 20% than in the parts above - check what it actually printed
before assuming your machine is misconfigured.

## After you have real numbers

Paste `results.csv` back. I will not choose Electron or Tauri from a
guess - D-025 requires the choice to be a logged decision (`D-0NN` in
`docs/decisions.md`) citing these three numbers, on this machine, and
that means the numbers have to exist first.
