// Harness-owned local browser control room process.
import { mkdir, writeFile, stat } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { dirname, basename, join, resolve } from 'node:path'
import type { Context } from 'cordis'
import { AutoCredentialStore, describeCredentialStore, FileCredentialStore, KeychainCredentialStore } from '../bundles/app-core/credentials.js'
import { FileConsentStore } from '../bundles/egress/store.js'
import { bootProfileCoding } from '../profiles/profile-coding.js'
import { LocalApiServer } from './local-api.js'
import { OpenAICompatibleProvider } from '../bundles/model-adapter/index.js'
import { loadUiSettings, uiSettingsRoutes } from './ui-settings.js'
import { skillRoutes } from './skill-routes.js'
import { createLocalModelSetup } from './local-model.js'
import { createProviderSetupMutationRoutes } from './provider-setup-routes.js'
import { FileProviderSetupAudit } from './provider-setup-audit.js'
import { createMemoryReadRoutes } from './memory-routes.js'
import { createApprovalReadRoutes, createApprovalContentReadRoutes, createApprovalMutationRoutes } from './approval-routes.js'
import { SQLiteTaskStore } from './task-store.js'
import { TaskUndo } from './task-undo.js'
import { SQLiteApprovalStore } from './approval-store.js'
import { SQLiteSessionIndexStore } from './session-index-store.js'
import { SQLiteWorkspaceStore } from '../bundles/app-core/workspaces.js'
import { SQLiteWorkspaceSnapshotStore } from '../bundles/app-core/workspace-snapshots.js'
import { createWorkspaceReadRoutes } from './workspace-routes.js'
import { createEvaluationReadRoutes } from './evaluation-routes.js'
import { createSessionReadRoutes, createSessionMutationRoutes } from './session-routes.js'
import { createProjectReadRoutes } from './project-routes.js'
import { createTaskReadRoutes, createTaskMutationRoutes, summarizeTaskSessionEvent, reconcileSessionIndex, type TaskMutationRuntime } from './task-routes.js'
import { loadSavedProviderConfig, providerSetupStorageKey, ProviderSetupService, SUPPORTED_REMOTE_PROVIDERS } from './provider-setup.js'
import { ModelPoolSQLiteStore } from '../bundles/model-pool/persistence.js'
import { migrateLegacyProviderSetup, ModelPoolProviderSetupService, toConfigEntry } from './model-pool-setup.js'
import { createModelPoolSetupMutationRoutes } from './model-pool-setup-routes.js'
import { ExternalMemorySQLiteStore } from '../bundles/memory-external/persistence.js'
import { ExternalMemorySetupService } from '../bundles/memory-external/setup.js'
import { createExternalMemoryReadRoutes, createExternalMemoryMutationRoutes } from './external-memory-routes.js'
import type { WizardIO } from '../cli/io.js'
import { LockTimeoutError, withFileLock } from '../util/filelock.js'

export interface UiOptions {
  projectRoot?: string
  projectId?: string
  port?: number
  /** Approval holds are denied when unanswered after this many milliseconds. */
  approvalTimeoutMs?: number
}

function safeProjectId(label: string, identity: string): string {
  const slug = label.replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 48) || 'project'
  const digest = createHash('sha256').update(identity).digest('hex').slice(0, 24)
  return `${slug}-${digest}`
}

export function resolveUiProjectId(projectRoot: string, explicitProjectId?: string): string {
  return safeProjectId(explicitProjectId ?? basename(projectRoot), explicitProjectId ?? projectRoot)
}

/**
 * Start the same-origin UI and API in the current Harness process.
 * The UI process boots the coding profile once and exposes active-profile read
 * routes and consent-gated setup mutations with implemented service owners and DTOs.
 * Project-local ownership is single-instance; task workers are drained before profile teardown.
 */
export async function runUi(io: Pick<WizardIO, 'print'>, options: UiOptions = {}): Promise<void> {
  if (options.approvalTimeoutMs !== undefined && (!Number.isSafeInteger(options.approvalTimeoutMs) || options.approvalTimeoutMs < 1 || options.approvalTimeoutMs > 2_147_483_647)) {
    throw new RangeError('ui: approvalTimeoutMs must be from 1 to 2147483647 milliseconds')
  }
  const projectRoot = resolve(options.projectRoot ?? process.cwd())
  const projectInfo = await stat(projectRoot).catch(() => undefined)
  if (!projectInfo?.isDirectory()) throw new Error(`ui: project root is not an accessible directory: ${projectRoot} (create the folder first, then start again)`)
  await mkdir(join(projectRoot, '.harness'), { recursive: true })
  await ignoreStateDirectory(join(projectRoot, '.harness'))
  const lockPath = join(projectRoot, '.harness', 'ui-instance.lock')
  try {
    await withFileLock(lockPath, () => runUiLocked(io, { ...options, projectRoot }), { timeoutMs: 0 })
  } catch (error) {
    if (error instanceof LockTimeoutError) throw new Error('ui: another Harness UI process already owns this project. Stop it before starting another instance.')
    throw error
  }
}

/** Keep local state, including the encrypted credential file and its key, out of the project's Git history. */
export async function ignoreStateDirectory(stateDirectory: string): Promise<void> {
  try {
    await writeFile(join(stateDirectory, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}

/** The installed package folder: the same answer from `src/` and from the compiled `dist/server/`. */
async function packageRoot(start: string): Promise<string> {
  for (let directory = start; ; directory = dirname(directory)) {
    if (await stat(join(directory, 'package.json')).catch(() => undefined)) return directory
    if (dirname(directory) === directory) throw new Error('ui: the Harness installation folder could not be found')
  }
}

async function runUiLocked(io: Pick<WizardIO, 'print'>, options: UiOptions): Promise<void> {
  const projectRoot = resolve(options.projectRoot ?? process.cwd())
  const projectInfo = await stat(projectRoot).catch(() => undefined)
  if (!projectInfo?.isDirectory()) throw new Error(`ui: project root is not an accessible directory: ${projectRoot} (create the folder first, then start again)`)

  const harnessRoot = await packageRoot(dirname(fileURLToPath(import.meta.url)))
  const staticRoot = join(harnessRoot, 'dist', 'web')
  const staticInfo = await stat(staticRoot).catch(() => undefined)
  if (!staticInfo?.isDirectory()) {
    throw new Error('ui: built assets are missing. Run npm run build:ui from the Harness repository before starting the UI.')
  }

  const projectId = resolveUiProjectId(projectRoot, options.projectId)
  const statePath = join(projectRoot, '.harness', 'state.sqlite')
  const taskStore = new SQLiteTaskStore(statePath)
  const approvalStore = new SQLiteApprovalStore(statePath)
  const sessionIndexStore = new SQLiteSessionIndexStore(statePath)
  const workspaceStore = new SQLiteWorkspaceStore(statePath)
  const workspaceSnapshotStore = new SQLiteWorkspaceSnapshotStore(statePath)
  const approvalOwnerId = randomUUID()
  const taskControllers = new Map<string, AbortController>()
  const activeTaskRuns = new Set<Promise<void>>()
  const taskRuntime: TaskMutationRuntime = { accepting: true, activeCreations: 0, waiters: new Set() }
  let ctx: Context | undefined
  let api: LocalApiServer | undefined
  let disposeTaskTimeline: (() => void) | undefined
  let modelPoolSetup: ModelPoolProviderSetupService | undefined
  let externalMemorySetup: ExternalMemorySetupService | undefined
  try {
    const credentials = new AutoCredentialStore(
      new KeychainCredentialStore('harness'),
      new FileCredentialStore({ path: join(projectRoot, '.harness', 'credentials.json') }),
    )
    const providerStorageKey = providerSetupStorageKey(projectId)
    const modelPoolStore = new ModelPoolSQLiteStore({ databasePath: statePath, projectId })
    const savedPoolEntries = await migrateLegacyProviderSetup(credentials, modelPoolStore, projectId)
    const savedProvider = await loadSavedProviderConfig(credentials, providerStorageKey)
    const savedPoolSecrets: Record<string, string> = {}
    for (const entry of savedPoolEntries) {
      const secret = await credentials.get(entry.keyRef)
      if (secret) savedPoolSecrets[entry.keyRef] = secret
    }
    const poolDefault = savedPoolEntries.find((entry) => entry.bindingConsent && entry.hostConsented && savedPoolSecrets[entry.keyRef])
    const poolSettings = await modelPoolStore.getSettings()
    const consentStore = new FileConsentStore(join(projectRoot, '.harness', 'consent.json'))
    await taskStore.recoverInterrupted(projectId)
    const modelAdapterConfig = savedProvider ? {
      openaiCompatible: { name: savedProvider.provider, baseUrl: savedProvider.baseUrl, model: savedProvider.model, apiKey: savedProvider.apiKey },
      default: savedProvider.provider,
      egress: { consent: savedProvider.bindingConsent },
    } : poolDefault ? {
      openaiCompatible: { name: 'pool-default-fallback', baseUrl: poolDefault.baseUrl, model: poolDefault.model, apiKey: savedPoolSecrets[poolDefault.keyRef] },
      default: 'pool-default-fallback',
      egress: { consent: true },
    } : undefined
    const allowedHosts = [...new Set([
      ...savedPoolEntries.filter((entry) => entry.hostConsented).map((entry) => entry.host),
      ...(savedProvider ? [savedProvider.host] : []),
    ])]
    const settingsPath = join(projectRoot, '.harness', 'settings.json')
    const settings = await loadUiSettings(settingsPath)
    const uiRoutes = uiSettingsRoutes(projectRoot, settingsPath)
    const limit = (hard: number) => ({ soft: Math.floor(hard * 0.8), hard })
    const budgets = {
      requests: { session: limit(settings.requestsPerDay), day: limit(settings.requestsPerDay) },
      tokens: { session: limit(settings.tokensPerDay), day: limit(settings.tokensPerDay) },
    }
    const skillsDirectory = join(projectRoot, '.harness', 'skills')
    await mkdir(skillsDirectory, { recursive: true })
    const skills = skillRoutes(skillsDirectory)
    ctx = await bootProfileCoding({
      skills: { dirs: [skillsDirectory] },
      agentLoop: { maxSteps: settings.maxSteps },
      policy: { approvalTimeoutMs: settings.approvalTimeoutSeconds * 1000, holdAllWrites: settings.askBeforeWrites === 1, approvalStore, approvalProjectId: projectId, approvalOwnerId, ...(options.approvalTimeoutMs !== undefined ? { approvalTimeoutMs: options.approvalTimeoutMs } : {}) },
      projectId,
      projectRoot,
      sessionLog: { path: join(projectRoot, '.harness', 'sessions') },
      memory: { path: join(projectRoot, '.harness', 'memory') },
      egress: {
        allowedHosts, consentStore,
        secrets: { ...savedPoolSecrets, ...(savedProvider ? { 'provider-setup-key': savedProvider.apiKey } : {}) },
      },
      modelPool: {
        enabled: poolSettings?.enabled ?? false,
        policyVersion: poolSettings?.policyVersion ?? 1,
        defaultTier: poolSettings?.defaultTier ?? 'medium',
        minimumTier: poolSettings?.minimumTier ?? 'small',
        maximumTier: poolSettings?.maximumTier ?? 'large',
        maxFailovers: poolSettings?.maxFailovers ?? 1,
        maxEscalations: poolSettings?.maxEscalations ?? 1,
        maxWaitMs: poolSettings?.maxWaitMs ?? 60_000,
        failover: { enabled: poolSettings?.failoverEnabled ?? false },
        escalation: { enabled: poolSettings?.escalationEnabled ?? false },
        entries: savedPoolEntries.map(toConfigEntry),
        persistence: { databasePath: statePath, projectId },
      },
      modelAdapter: { ...modelAdapterConfig, budgets },
    })
    disposeTaskTimeline = ctx.log.addListener(async (event, metadata) => {
      const eventData = event.data && typeof event.data === 'object' && !Array.isArray(event.data) ? event.data as Record<string, unknown> : undefined
      const diffContent = event.type === 'file.change' && typeof eventData?.['diff'] === 'string' ? eventData['diff'] : undefined
      let indexed: Awaited<ReturnType<SQLiteSessionIndexStore['get']>> | undefined
      try { indexed = await sessionIndexStore.get(projectId, event.sessionId) } catch { /* keep durable task history independent of the catalog */ }
      let nextSeq = (indexed?.lastSeq ?? 0) + 1
      if (event.seq < nextSeq) {
        // Repair task history even when the session catalog already has this event.
        await taskStore.appendTimelineEvent(projectId, event, summarizeTaskSessionEvent(event), diffContent)
        return
      }
      const gap = event.seq - nextSeq
      if (gap > 5_000) {
        await taskStore.appendTimelineEvent(projectId, event, summarizeTaskSessionEvent(event), diffContent)
        return
      }
      try {
        while (nextSeq < event.seq) {
          const previousSeq = indexed?.lastSeq ?? 0
          await reconcileSessionIndex(ctx!, sessionIndexStore, projectId, event.sessionId, Math.min(1_000, event.seq - nextSeq), taskStore)
          indexed = await sessionIndexStore.get(projectId, event.sessionId)
          if ((indexed?.lastSeq ?? 0) <= previousSeq) throw new Error('session index reconciliation made no progress')
          nextSeq = (indexed?.lastSeq ?? 0) + 1
        }
      } catch {
        // JSONL is the durable source of truth. The session catalog can be rebuilt on the next read.
      }
      // Task history is required for continuation and must not be silently dropped.
      await taskStore.appendTimelineEvent(projectId, event, summarizeTaskSessionEvent(event), diffContent)
      try {
        await sessionIndexStore.append(projectId, event, summarizeTaskSessionEvent(event), metadata && 'nextByteOffset' in metadata ? metadata.nextByteOffset : undefined)
      } catch {
        // The session catalog is a rebuildable projection; task history has already been persisted.
      }
    })
    const providerSetupAudit = new FileProviderSetupAudit(join(projectRoot, '.harness', 'provider-setup-events.jsonl'))
    const modelPoolSetupAudit = new FileProviderSetupAudit(join(projectRoot, '.harness', 'model-pool-setup-events.jsonl'))
    modelPoolSetup = new ModelPoolProviderSetupService({
      projectId, credentials, persistence: modelPoolStore, modelPool: ctx.modelPool,
      egress: ctx.egress, audit: modelPoolSetupAudit,
    })
    await modelPoolSetup.loadAndRegister()
    const externalMemoryStore = new ExternalMemorySQLiteStore({ databasePath: statePath, projectId })
    externalMemorySetup = new ExternalMemorySetupService({ projectId, credentials, store: externalMemoryStore, memory: ctx.memoryExternal, egress: ctx.egress })
    await externalMemorySetup.loadAndConfigure()
    const providerSetup = new ProviderSetupService({ credentials, storageKey: providerStorageKey, egress: ctx.egress, audit: providerSetupAudit })
    const activeRemoteProviders = () => Object.keys(SUPPORTED_REMOTE_PROVIDERS).filter((name) => ctx!.llm.has(name))

    const localModel = createLocalModelSetup(ctx.llm, join(projectRoot, '.harness', 'local-model.json'))
    await localModel.restore()

    api = new LocalApiServer({
      maxBodyBytes: 400 * 1024,
      staticRoot,
      redact: (value) => ctx!.egress.redactValue(value),
      readRoutes: {
        ...createMemoryReadRoutes(ctx),
        ...createExternalMemoryReadRoutes(externalMemorySetup),
        ...createApprovalReadRoutes(ctx),
        ...createApprovalContentReadRoutes(ctx),
        ...createTaskReadRoutes(ctx, taskStore, projectId, sessionIndexStore),
        ...createSessionReadRoutes(ctx, sessionIndexStore, projectId),
        ...createProjectReadRoutes(ctx, projectRoot, projectId),
        ...createWorkspaceReadRoutes(workspaceStore, workspaceSnapshotStore, projectId),
        ...createEvaluationReadRoutes(ctx, sessionIndexStore, projectId),
        ...localModel.readRoutes,
        ...uiRoutes.readRoutes,
        ...skills.readRoutes,
        '/api/v1/providers': () => ({ providers: ctx!.llm.list(32).map((name) => name.slice(0, 128)) }),
        '/api/v1/tools': () => ({ tools: ctx!.tools.list(100).map((tool) => ({ name: tool.name.slice(0, 128), description: tool.description.slice(0, 512), actionClass: tool.actionClass.slice(0, 32) })) }),
        '/api/v1/tool-activity': () => ({ entries: ctx!.tools.activity(100) }),
        '/api/v1/egress': async () => ctx!.egress.status(),
        '/api/v1/budgets': async () => ctx!.llm.budget ? { configured: true, status: await ctx!.llm.budget.statusAsync() } : { configured: false },
        '/api/v1/provider-setup': async () => providerSetup.status(activeRemoteProviders()),
        '/api/v1/model-pool': async () => modelPoolSetup!.list(),
        '/api/v1/doctor': async () => ({
          budgets: ctx!.llm.budget ? { configured: true, status: await ctx!.llm.budget.statusAsync() } : { configured: false },
          credentials: { active: await describeCredentialStore(credentials) },
          egress: await ctx!.egress.status(),
          providers: ctx!.llm.list(32).map((name) => name.slice(0, 128)),
          rateLimit: ctx!.llm.rateLimitStatus() ?? null,
        }),
      },
      mutationRoutes: {
        ...localModel.mutationRoutes,
        ...uiRoutes.mutationRoutes,
        ...skills.mutationRoutes,
        ...createProviderSetupMutationRoutes(providerSetup, activeRemoteProviders, async () => {
          const config = await loadSavedProviderConfig(credentials, providerStorageKey)
          if (!config?.bindingConsent || ctx!.llm.has(config.provider)) return false
          ctx!.egress.registerSecret('provider-setup-key', config.apiKey)
          ctx!.egress.addAllowedHost(config.host, true)
          ctx!.llm.register(config.provider, new OpenAICompatibleProvider({ name: config.provider, baseUrl: config.baseUrl, model: config.model, apiKey: config.apiKey }), { default: true, consent: true })
          return true
        }),
        ...createModelPoolSetupMutationRoutes(modelPoolSetup),
        ...createExternalMemoryMutationRoutes(externalMemorySetup),
        ...createApprovalMutationRoutes(ctx),
        ...createTaskMutationRoutes(ctx, taskStore, projectId, taskControllers, sessionIndexStore, activeTaskRuns, taskRuntime, new TaskUndo(projectRoot)),
        ...createSessionMutationRoutes(ctx, sessionIndexStore, projectId),
      },
      capabilities: () => ({
        profile: 'coding',
        projectId,
        services: {
          egress: !!ctx!.egress,
          llmService: !!ctx!.llm,
          tools: !!ctx!.tools,
          sessionLog: !!ctx!.log,
          policy: !!ctx!.policy,
          memory: !!ctx!.memory,
          orchestrator: !!ctx!.orchestrator,
          evaluation: !!ctx!.eval,
          externalMemory: !!ctx!.memoryExternal,
        },
        routes: {
          health: true,
          capabilities: true,
          doctor: true,
          providers: true,
          providerSetup: true,
          modelPool: true,
          tools: true,
          toolActivity: true,
          budgets: true,
          egress: true,
          tasks: true,
          approvals: true,
          sessions: true,
          sessionEvents: true,
          projects: true,
          projectFiles: true,
          projectSearch: true,
          workspaces: true,
          workspaceSnapshots: true,
          evaluation: true,
          memoryEpisodes: true,
          memoryCompaction: true,
          externalMemory: true,
        },
      }),
    })
    const address = await api.start(options.port ?? 4173)
    io.print(`Harness UI listening at ${address.url}`)
    io.print(`Sign in (works once): ${address.url}/#key=${api.takeBootstrapSecret()}`)
    io.print('Keep that link private. Restart Harness to get a new one.')
    io.print('Press Ctrl+C to stop. Browser access is local to this machine.')
    await waitForShutdown()
  } finally {
    taskRuntime.accepting = false
    modelPoolSetup?.clearPending()
    externalMemorySetup?.clearPending()
    try {
      await api?.stop()
    } finally {
      if (taskRuntime.activeCreations > 0) {
        await new Promise<void>((resolvePromise) => taskRuntime.waiters.add(resolvePromise))
      }
      for (const controller of taskControllers.values()) controller.abort(new Error('Harness UI is shutting down'))
      await Promise.allSettled([...activeTaskRuns])
      disposeTaskTimeline?.()
      await (ctx as unknown as { stop?: () => Promise<void> } | undefined)?.stop?.()
    }
  }
}


function waitForShutdown(): Promise<void> {
  return new Promise((resolvePromise) => {
    const finish = () => {
      process.off('SIGINT', finish)
      process.off('SIGTERM', finish)
      resolvePromise()
    }
    process.once('SIGINT', finish)
    process.once('SIGTERM', finish)
  })
}
