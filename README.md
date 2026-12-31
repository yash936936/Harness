# Harness

Harness is a TypeScript multi-agent coding platform built on [Cordis](https://github.com/cordiverse/cordis). Profiles compose model access, tools, retrieval, memory, orchestration, policy gates, sandbox providers, and evaluation.

**Project status (2026-11-21):** the repository has completed the Phase 2 shared SQLite implementation and the Phase 3 memory/retrieval storage slices. Main CI run #44822435655 passed the full Ubuntu/Windows Node 20/22 matrix and mandatory architecture, docs, dependency/security, and license checks. The full file-by-file audit is still in progress. D-118 selects Vercel Sandbox as the first provider, but end-to-end workspace transfer, result synchronization, lifecycle acceptance, and live provider acceptance remain incomplete. The command tool stays disabled.

## Quick start (v0.1.0 prototype)

Needs Node 20.19+ or 22.12+ and an OpenAI or OpenRouter API key.

```sh
npm ci
npm start -- --project-root /path/to/your/project
```

1. Open the one-time sign-in link printed in the terminal.
2. Under **Setup**, test your provider key and grant both consents.
3. Stop Harness (Ctrl+C), start it again and open the new link.
4. Under **Tasks**, describe the change you want.

Harness can create and edit files inside the project root, and it asks before each write in the UI. Still use a Git repository and review the diff. It cannot run commands. Local state, including the encrypted API key and its key file, lives in `.harness/`; never share that folder.

## Install as a command

From a source checkout (`npm ci` also builds):

```sh
npm pack
npm install -g ./harness-0.1.0.tgz
cd /path/to/your/project
harness ui
```

## Current decisions

- D-110: Docker/WSL/Crabbox S0 is permanently held; S1 is deferred.
- D-117: no host command execution or local fallback. Model and sandbox egress require separate consent and host allowlists.
- D-118: Vercel Sandbox is the first provider, not yet end-to-end accepted.
- D-109: scoring requires 10+ genuine sessions and owner labels committed/hashed before scoring.
- D-123: source release of the v0.1.0 local prototype. No npm package, hosted service, or model weights.

See [current state](docs/STATE.md), [build plan](docs/BUILD-PLAN.md), and [roadmap](docs/ROADMAP.md).

## Development checks

```sh
npm ci
npm run check
npm run docs:check
```

Audit branch CI run 43516548037 passed on commit `30401b9267fbf5e2578b752f61ba802a2e1dba1c`, including Ubuntu and Windows checks, dependency audit, docs drift, and license inventory. Follow [STATE.md](docs/STATE.md) for the current branch and merge status.

## Capability boundary

The governed coding flow supports policy-gated project file operations. Cloud command execution is not yet exposed through the CLI. Do not use host subprocess execution as a substitute. The example cloud workflow is intentionally omitted until workspace transfer and result synchronization are safe and integrated.

Original project code is licensed under Apache-2.0. Third-party dependencies and model artifacts retain their own terms; see [generated dependency inventory](THIRD_PARTY_LICENSES.generated.md).
