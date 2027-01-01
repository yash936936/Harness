import { describe, expect, it } from 'vitest'
import { readableResult } from '../app/web/chat'

describe('chat result text', () => {
  it('drops internal subtask ids and keeps the rest', () => {
    expect(readableResult('s1: Created a.txt\n\ns2: Updated b.txt: done')).toBe('Created a.txt\n\nUpdated b.txt: done')
  })
})
