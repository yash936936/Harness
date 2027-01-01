import { describe, expect, it } from 'vitest'
import { parseBlocks } from '../app/web/markdown'

describe('chat markdown', () => {
  it('separates headings, lists, code and paragraphs', () => {
    const blocks = parseBlocks('## Title\nText\n- a\n- b\n1. c\n```py\n# not a heading\n```')
    expect(blocks.map((block) => block.kind)).toEqual(['heading', 'paragraph', 'list', 'list', 'code'])
    expect(blocks[4]).toEqual({ kind: 'code', lang: 'py', text: '# not a heading' })
  })

  it('ends on an unclosed fence without looping', () => {
    expect(parseBlocks('```\nabc')).toEqual([{ kind: 'code', lang: '', text: 'abc' }])
  })
})
