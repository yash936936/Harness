import { describe, expect, it } from 'vitest'
import { resolveUiProjectId } from '../src/server/start-ui.js'

describe('UI project consent identity', () => {
  it('does not collide for projects with the same directory name', () => {
    const first = resolveUiProjectId('/workspace/alpha/app')
    const second = resolveUiProjectId('/workspace/beta/app')
    expect(first).not.toBe(second)
    expect(first.startsWith('app-')).toBe(true)
    expect(second.startsWith('app-')).toBe(true)
    expect(first).not.toContain('/workspace')
  })

  it('preserves an explicitly shared project identity when requested', () => {
    expect(resolveUiProjectId('/workspace/alpha/app', 'team-project'))
      .toBe(resolveUiProjectId('/workspace/beta/app', 'team-project'))
  })

  it('bounds the label and identity length', () => {
    expect(resolveUiProjectId('/workspace/' + 'x'.repeat(200))).toMatch(/^[A-Za-z0-9_.-]{1,48}-[a-f0-9]{24}$/)
  })
})
