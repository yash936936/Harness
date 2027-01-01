import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LocalApiHandler, LocalApiMutationRoute } from './local-api.js'
import { LocalApiRouteError } from './local-api.js'

/** Every adjustable value with its range. The UI builds its form from this table. */
export const SETTINGS = {
  maxSteps: { label: 'Agent steps per subtask', min: 1, max: 50, value: 10 },
  approvalTimeoutSeconds: { label: 'Seconds to answer an approval', min: 30, max: 3600, value: 120 },
  requestsPerDay: { label: 'Model requests per day', min: 50, max: 100_000, value: 2_000 },
  tokensPerDay: { label: 'Model tokens per day', min: 100_000, max: 100_000_000, value: 7_500_000 },
  askBeforeWrites: { label: 'Ask before every file write (1 = yes, 0 = only risky writes)', min: 0, max: 1, value: 1 },
} as const
export type UiSettings = Record<keyof typeof SETTINGS, number>
const MAX_UPLOAD_BYTES = 256 * 1024

const valid = (key: string, value: unknown) => {
  const rule = SETTINGS[key as keyof typeof SETTINGS]
  return rule !== undefined && Number.isSafeInteger(value) && (value as number) >= rule.min && (value as number) <= rule.max
}

export async function loadUiSettings(path: string): Promise<UiSettings> {
  let saved: Record<string, unknown> = {}
  try { saved = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown> } catch { /* defaults */ }
  return Object.fromEntries(Object.entries(SETTINGS).map(([key, rule]) => [key, valid(key, saved?.[key]) ? saved[key] : rule.value])) as UiSettings
}

/** Store a file the person chose, inside `uploads/`, never replacing anything. */
export async function saveUpload(root: string, name: string, content: Buffer): Promise<string> {
  const safe = name.replace(/^.*[\\/]/, '').replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '').slice(-80) || 'file.txt'
  const directory = join(root, 'uploads')
  await mkdir(directory, { recursive: true })
  if (!(await lstat(directory)).isDirectory()) throw new Error('uploads is not a folder')
  for (let attempt = 0; attempt < 100; attempt++) {
    const file = attempt ? `${attempt}-${safe}` : safe
    try {
      await writeFile(join(directory, file), content, { flag: 'wx' })
      return `uploads/${file}`
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new Error('too many files with that name')
}

export function uiSettingsRoutes(root: string, path: string): { readRoutes: Record<string, LocalApiHandler>; mutationRoutes: Record<string, LocalApiMutationRoute> } {
  return {
    readRoutes: {
      '/api/v1/ui-settings': async () => {
        const values = await loadUiSettings(path)
        return { settings: Object.entries(SETTINGS).map(([key, rule]) => ({ key, ...rule, value: values[key as keyof UiSettings] })) }
      },
    },
    mutationRoutes: {
      '/api/v1/ui-settings/save': {
        validate: (body) => !!body && typeof body === 'object' && Object.entries(body).every(([key, value]) => Object.hasOwn(SETTINGS, key) && valid(key, value)),
        async handle({ request }) {
          const next = { ...await loadUiSettings(path), ...request.body as Partial<UiSettings> }
          await writeFile(path, JSON.stringify(next), { mode: 0o600 })
          return { saved: true }
        },
      },
      '/api/v1/uploads': {
        validate: (body) => {
          const value = body as { name?: unknown; data?: unknown } | null
          return typeof value?.name === 'string' && value.name.length <= 255 && typeof value.data === 'string'
        },
        async handle({ request }) {
          const { name, data } = request.body as { name: string; data: string }
          const content = Buffer.from(data, 'base64')
          if (content.length > MAX_UPLOAD_BYTES || content.includes(0)) throw new LocalApiRouteError(409, 'conflict', 'Only text files up to 256 KB can be attached.')
          return { path: await saveUpload(root, name, content) }
        },
      },
    },
  }
}
