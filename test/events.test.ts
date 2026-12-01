import { describe, expect, it } from 'vitest'
// @ts-expect-error -- the dependency-free event reducer is a Node script without a declaration file.
import { summarise } from '../scripts/events/lib.mjs'

describe('failure event summary resolution status', () => {
  it('does not treat the word threshold as an on-hold decision', () => {
    const rows = summarise([
      {
        ts: '2026-12-01T01:13:00.000Z',
        kind: 'failure',
        area: 'CI',
        outcome: 'failure',
        signature: 'semantic compaction test timeout',
      },
      {
        ts: '2026-12-01T01:22:00.000Z',
        kind: 'resolution',
        area: 'CI',
        signature: 'semantic compaction test timeout',
        summary: 'Reduced the fixture below the 64 KiB compaction threshold; full CI passed.',
      },
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0]?.count).toBe(0)
    expect(rows[0]?.status).toBe('resolved')
  })

  it('preserves an explicit on-hold resolution', () => {
    const rows = summarise([
      {
        ts: '2026-12-01T01:13:00.000Z',
        kind: 'failure',
        area: 'S0',
        outcome: 'failure',
        signature: 'held environment failure',
      },
      {
        ts: '2026-12-01T01:22:00.000Z',
        kind: 'resolution',
        area: 'S0',
        signature: 'held environment failure',
        summary: 'Put on hold under decision D-110.',
      },
    ])
    expect(rows[0]?.count).toBe(0)
    expect(rows[0]?.status).toBe('on-hold')
  })
})
