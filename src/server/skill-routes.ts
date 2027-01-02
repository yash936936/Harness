import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseSkillMd } from '../bundles/skills/index.js'
import { LocalApiRouteError, type LocalApiHandler, type LocalApiMutationRoute } from './local-api.js'

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/
const MAX_BYTES = 32 * 1024
const isName = (value: unknown): value is string => typeof value === 'string' && value.length <= 64 && NAME.test(value)

/** Build and check a SKILL.md before it is stored, so a bad one is refused with its reason. */
export function checkSkill(markdown: string): { name: string; description: string } {
  const refuse = (why: string) => { throw new LocalApiRouteError(409, 'conflict', why) }
  if (Buffer.byteLength(markdown) > MAX_BYTES) refuse('A skill can be at most 32 KB.')
  const parsed = parseSkillMd(markdown)
  if (!parsed.ok) return refuse(`SKILL.md was not understood: ${parsed.error}`)
  const front = parsed.ok ? parsed.meta : {}
  if (!isName(front.name)) refuse('The skill needs a "name" of lowercase letters, numbers and single hyphens.')
  if (typeof front.description !== 'string' || !front.description || front.description.length > 1024) refuse('The skill needs a "description".')
  return { name: front.name as string, description: front.description as string }
}

export function skillRoutes(directory: string): { readRoutes: Record<string, LocalApiHandler>; mutationRoutes: Record<string, LocalApiMutationRoute> } {
  return {
    readRoutes: {
      '/api/v1/skills': async () => {
        const skills: { name: string; description: string }[] = []
        for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
          if (!entry.isDirectory()) continue
          try { skills.push(checkSkill(await readFile(join(directory, entry.name, 'SKILL.md'), 'utf8'))) } catch { /* not listed */ }
        }
        return { skills: skills.slice(0, 100) }
      },
    },
    mutationRoutes: {
      '/api/v1/skills/save': {
        validate: (body) => typeof (body as { markdown?: unknown } | null)?.markdown === 'string',
        async handle({ request }) {
          const { markdown } = request.body as { markdown: string }
          const { name } = checkSkill(markdown)
          const folder = join(directory, name)
          await mkdir(folder, { recursive: true })
          if (!(await lstat(folder)).isDirectory()) throw new LocalApiRouteError(409, 'conflict', 'That skill folder is a link.')
          await rm(join(folder, 'SKILL.md'), { force: true })
          await writeFile(join(folder, 'SKILL.md'), markdown, { flag: 'wx' })
          return { name }
        },
      },
      '/api/v1/skills/delete': {
        validate: (body) => isName((body as { name?: unknown } | null)?.name),
        async handle({ request }) {
          await rm(join(directory, (request.body as { name: string }).name), { recursive: true, force: true })
          return { deleted: true }
        },
      },
    },
  }
}
