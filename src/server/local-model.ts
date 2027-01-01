import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { OllamaProvider, OpenAICompatibleProvider, type LLMService } from '../bundles/model-adapter/index.js'
import { LocalApiRouteError, type LocalApiHandler, type LocalApiMutationRoute } from './local-api.js'

export const LOCAL_KINDS = { ollama: 'http://127.0.0.1:11434', lmstudio: 'http://127.0.0.1:1234' } as const
export type LocalKind = keyof typeof LOCAL_KINDS
export interface LocalModelConfig { kind: LocalKind; baseUrl: string; model: string; textToolCalls: boolean }

/** Only this machine: a "local" model must never become a way to send project files somewhere else. */
export function localOrigin(value: unknown, fallback: string): string | undefined {
  if (value === undefined || value === '') return fallback
  if (typeof value !== 'string' || value.length > 200) return undefined
  let url: URL
  try { url = new URL(value) } catch { return undefined }
  const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127(\.\d{1,3}){3}$/.test(url.hostname)
  return url.protocol === 'http:' && loopback && !url.username && !url.password ? url.origin : undefined
}

export async function listLocalModels(kind: LocalKind, baseUrl: string, fetcher: typeof fetch = fetch): Promise<string[]> {
  const response = await fetcher(baseUrl + (kind === 'ollama' ? '/api/tags' : '/v1/models'), { redirect: 'error', signal: AbortSignal.timeout(5_000) })
  if (!response.ok) throw new Error(`the local server answered ${response.status}`)
  const body = await response.json() as { models?: { name?: unknown }[]; data?: { id?: unknown }[] }
  const names = kind === 'ollama' ? body.models?.map((entry) => entry.name) : body.data?.map((entry) => entry.id)
  return (names ?? []).filter((name): name is string => typeof name === 'string' && name.length > 0 && name.length <= 128).slice(0, 100)
}

export function createLocalModelSetup(llm: LLMService, path: string): {
  restore(): Promise<void>
  readRoutes: Record<string, LocalApiHandler>
  mutationRoutes: Record<string, LocalApiMutationRoute>
} {
  let active: { config: LocalModelConfig; unload: () => void } | undefined

  function load(config: LocalModelConfig): void {
    active?.unload()
    active = undefined
    const provider = config.kind === 'ollama'
      ? new OllamaProvider({ model: config.model, baseUrl: config.baseUrl, textToolCalls: config.textToolCalls, timeoutMs: 300_000 })
      : new OpenAICompatibleProvider({ name: config.kind, model: config.model, baseUrl: `${config.baseUrl}/v1`, apiKey: 'local', timeoutMs: 300_000 })
    active = { config, unload: llm.register(config.kind, provider, { default: true, consent: true }) }
  }

  const parse = (body: unknown): { kind: LocalKind; baseUrl: string } | undefined => {
    const value = body as { kind?: unknown; baseUrl?: unknown } | null
    if (!value || (value.kind !== 'ollama' && value.kind !== 'lmstudio')) return undefined
    const baseUrl = localOrigin(value.baseUrl, LOCAL_KINDS[value.kind])
    return baseUrl ? { kind: value.kind, baseUrl } : undefined
  }

  return {
    async restore() {
      try {
        const saved = JSON.parse(await readFile(path, 'utf8')) as LocalModelConfig
        const target = parse(saved)
        if (target && typeof saved.model === 'string' && saved.model) load({ ...target, model: saved.model, textToolCalls: saved.textToolCalls === true })
      } catch { /* nothing saved, or unreadable: the person can set it up again */ }
    },
    readRoutes: { '/api/v1/local-model': () => ({ configured: active?.config ?? null }) },
    mutationRoutes: {
      '/api/v1/local-model/detect': {
        validate: (body) => parse(body) !== undefined,
        async handle({ request }) {
          const target = parse(request.body)!
          try { return { models: await listLocalModels(target.kind, target.baseUrl) } } catch {
            throw new LocalApiRouteError(409, 'conflict', `No model server answered at ${target.baseUrl}. Start it, then try again.`)
          }
        },
      },
      '/api/v1/local-model/use': {
        validate: (body) => {
          const model = (body as { model?: unknown } | null)?.model
          return parse(body) !== undefined && typeof model === 'string' && model.length > 0 && model.length <= 128
        },
        async handle({ request }) {
          const body = request.body as { model: string; textToolCalls?: boolean }
          const config = { ...parse(body)!, model: body.model, textToolCalls: body.textToolCalls === true }
          load(config)
          await mkdir(dirname(path), { recursive: true })
          await writeFile(path, JSON.stringify(config), { mode: 0o600 })
          return { configured: config }
        },
      },
      '/api/v1/local-model/remove': {
        validate: () => true,
        async handle() {
          active?.unload()
          active = undefined
          await rm(path, { force: true })
          return { configured: null }
        },
      },
    },
  }
}
