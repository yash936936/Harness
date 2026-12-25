// Harness-owned local browser control room process.
import { stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { basename, join, resolve } from 'node:path'
import type { Context } from 'cordis'
import { AutoCredentialStore, describeCredentialStore, FileCredentialStore, KeychainCredentialStore } from '../bundles/app-core/credentials.js'
import { FileConsentStore } from '../bundles/egress/store.js'
import { bootProfileCoding } from '../profiles/profile-coding.js'
import { LocalApiRouteError, LocalApiServer } from './local-api.js'
import { loadSavedProviderConfig, providerSetupStorageKey, ProviderSetupService, SUPPORTED_REMOTE_PROVIDERS, validateProviderConfirmationBody, validateProviderSaveBody, validateProviderTestBody } from './provider-setup.js'
import type { WizardIO } from '../cli/io.js'

export interface UiOptions {
  projectRoot?: string
  projectId?: string
  port?: number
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
 * Other feature routes remain absent until their contracts are implemented.
 */
export async function runUi(io: Pick<WizardIO, 'print'>, options: UiOptions = {}): Promise<void> {
  const projectRoot = resolve(options.projectRoot ?? process.cwd())
  const projectInfo = await stat(projectRoot).catch(() => undefined)
  if (!projectInfo?.isDirectory()) throw new Error(`ui: project root is not an accessible directory: ${projectRoot}`)

  const harnessRoot = fileURLToPath(new URL('../../', import.meta.url))
  const staticRoot = join(harnessRoot, 'dist', 'web')
  const staticInfo = await stat(staticRoot).catch(() => undefined)
  if (!staticInfo?.isDirectory()) {
    throw new Error('ui: built assets are missing. Run npm run build:ui from the Harness repository before starting the UI.')
  }

  const projectId = resolveUiProjectId(projectRoot, options.projectId)
  let ctx: Context | undefined
  let api: LocalApiServer | undefined
  try {
    const credentials = new AutoCredentialStore(
      new KeychainCredentialStore('harness'),
      new FileCredentialStore({ path: join(projectRoot, '.harness', 'credentials.json') }),
    )
    const providerStorageKey = providerSetupStorageKey(projectId)
    const savedProvider = await loadSavedProviderConfig(credentials, providerStorageKey)
    const consentStore = new FileConsentStore(join(projectRoot, '.harness', 'consent.json'))
    ctx = await bootProfileCoding({
      projectId,
      projectRoot,
      sessionLog: { path: join(projectRoot, '.harness', 'sessions') },
      egress: { allowedHosts: savedProvider ? [savedProvider.host] : [], consentStore, secrets: savedProvider ? { 'provider-setup-key': savedProvider.apiKey } : {} },
      ...(savedProvider ? { modelAdapter: {
        openaiCompatible: { name: savedProvider.provider, baseUrl: savedProvider.baseUrl, model: savedProvider.model, apiKey: savedProvider.apiKey },
        default: savedProvider.provider,
        egress: { consent: savedProvider.bindingConsent },
      } } : {}),
    })
    const providerSetup = new ProviderSetupService({ credentials, storageKey: providerStorageKey, egress: ctx.egress })
    const activeRemoteProviders = () => Object.keys(SUPPORTED_REMOTE_PROVIDERS).filter((name) => ctx!.llm.has(name))

    api = new LocalApiServer({
      staticRoot,
      redact: (value) => ctx!.egress.redactValue(value),
      readRoutes: {
        '/api/v1/providers': () => ({ providers: ctx!.llm.list(32).map((name) => name.slice(0, 128)) }),
        '/api/v1/tools': () => ({ tools: ctx!.tools.list(100).map((tool) => ({ name: tool.name.slice(0, 128), description: tool.description.slice(0, 512), actionClass: tool.actionClass.slice(0, 32) })) }),
        '/api/v1/egress': async () => ctx!.egress.status(),
        '/api/v1/budgets': async () => ctx!.llm.budget ? { configured: true, status: await ctx!.llm.budget.statusAsync() } : { configured: false },
        '/api/v1/provider-setup': async () => providerSetup.status(activeRemoteProviders()),
        '/api/v1/doctor': async () => ({
          budgets: ctx!.llm.budget ? { configured: true, status: await ctx!.llm.budget.statusAsync() } : { configured: false },
          credentials: { active: await describeCredentialStore(credentials) },
          egress: await ctx!.egress.status(),
          providers: ctx!.llm.list(32).map((name) => name.slice(0, 128)),
          rateLimit: ctx!.llm.rateLimitStatus() ?? null,
        }),
      },
      mutationRoutes: {
        '/api/v1/providers/test': { validate: validateProviderTestBody, handle: ({ request }) => providerSetupAction(() => providerSetup.test(request.body)) },
        '/api/v1/providers/save': { validate: validateProviderSaveBody, handle: ({ request }) => providerSetupAction(() => providerSetup.save(request.body, activeRemoteProviders())) },
        '/api/v1/providers/revoke-binding-consent': { validate: validateProviderConfirmationBody, handle: () => providerSetup.revokeBindingConsent() },
        '/api/v1/providers/delete': { validate: validateProviderConfirmationBody, handle: () => providerSetup.deleteProvider() },
        '/api/v1/egress/grant': { validate: validateProviderConfirmationBody, handle: () => providerSetupAction(() => providerSetup.grantProjectConsent()) },
        '/api/v1/egress/revoke': { validate: validateProviderConfirmationBody, handle: () => providerSetup.revokeProjectConsent() },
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
        },
        routes: {
          health: true,
          capabilities: true,
          doctor: true,
          providers: true,
          providerSetup: true,
          tools: true,
          budgets: true,
          egress: true,
          sessions: false,
          sessionEvents: false,
        },
      }),
    })
    const address = await api.start(options.port ?? 4173)
    io.print(`Harness UI listening at ${address.url}`)
    io.print('Press Ctrl+C to stop. Browser access is local to this machine.')
    await waitForShutdown()
  } finally {
    try {
      await api?.stop()
    } finally {
      await (ctx as unknown as { stop?: () => Promise<void> } | undefined)?.stop?.()
    }
  }
}


async function providerSetupAction<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action()
  } catch (error) {
    if (error instanceof TypeError) throw new LocalApiRouteError(400, 'invalid_request', 'provider setup request is invalid')
    if (error instanceof Error && /already registered|already saved|already being saved|another provider save is already in progress|expired or is unknown|binding consent is required|not on the active project model-egress allowlist|cancelled by a consent change/.test(error.message)) {
      throw new LocalApiRouteError(409, 'conflict', error.message)
    }
    throw error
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
