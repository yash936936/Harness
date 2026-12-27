import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
// @ts-expect-error -- the dependency-free event reducer is a Node script without a declaration file.
import { readEvents, replayEvents, summarise } from '../scripts/events/lib.mjs'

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


describe('append-only event history replay', () => {
  it('preserves source timestamps and is idempotent', () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-event-replay-'))
    const file = join(dir, 'events.jsonl')
    const event = {
      ts: '2026-12-01T07:32:47.000Z', kind: 'review', actor: 'assistant', area: 'event-history',
      outcome: 'success', ref: 'PR #219', summary: 'Imported historical event through appendEvent.',
    }
    try {
      expect(replayEvents([event], file)).toBe(1)
      expect(replayEvents([event], file)).toBe(0)
      expect(readEvents(file)).toEqual([event])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rejects malformed historical records before appending them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-event-replay-invalid-'))
    const file = join(dir, 'events.jsonl')
    try {
      const valid = {
        ts: '2026-12-01T07:32:47.000Z', kind: 'review', actor: 'assistant', area: 'event-history',
        outcome: 'success', ref: 'PR #219', summary: 'must not be partially appended',
      }
      expect(() => replayEvents([valid, { kind: 'review', area: 'event-history' }], file)).toThrow(/invalid historical event/)
      expect(readEvents(file)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
