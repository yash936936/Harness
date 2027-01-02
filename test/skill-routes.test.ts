import { describe, expect, it } from 'vitest'
import { checkSkill } from '../src/server/skill-routes.js'
import { expandCommand } from '../app/web/commands'

describe('skills and commands', () => {
  it('accepts a proper skill and refuses a path as a name', () => {
    expect(checkSkill('---\nname: code-review\ndescription: "Review code"\n---\nBody')).toMatchObject({ name: 'code-review' })
    expect(() => checkSkill('---\nname: ../x\ndescription: d\n---\nB')).toThrow()
    expect(() => checkSkill('no frontmatter')).toThrow()
  })

  it('expands saved commands and leaves other text alone', () => {
    expect(expandCommand('/explain a.ts', { explain: 'Explain $ARGS simply' })).toBe('Explain a.ts simply')
    expect(expandCommand('/help', { explain: 'x' })).toBe('/help')
    expect(expandCommand('/constructor', {})).toBe('/constructor')
  })
})
