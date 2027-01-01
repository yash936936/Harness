/** A small, safe Markdown renderer. It only creates elements and text nodes, so model output is never parsed as HTML. */
export type Block =
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'paragraph'; text: string }

const ITEM = /^\s*(?:([-*])|\d+\.)\s+(.*)$/

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const blocks: Block[] = []
  for (let index = 0; index < lines.length;) {
    const line = lines[index]!
    const fence = /^```\s*([\w+-]*)/.exec(line)
    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    const item = ITEM.exec(line)
    if (fence) {
      const body: string[] = []
      for (index++; index < lines.length && !lines[index]!.startsWith('```'); index++) body.push(lines[index]!)
      index++
      blocks.push({ kind: 'code', lang: fence[1]!, text: body.join('\n') })
    } else if (heading) {
      blocks.push({ kind: 'heading', level: heading[1]!.length, text: heading[2]! })
      index++
    } else if (item) {
      const ordered = !item[1]
      const items: string[] = []
      for (let next = ITEM.exec(lines[index] ?? ''); next && !next[1] === ordered; next = ITEM.exec(lines[++index] ?? '')) items.push(next[2]!)
      blocks.push({ kind: 'list', ordered, items })
    } else if (!line.trim()) {
      index++
    } else {
      const body = [line]
      for (index++; index < lines.length && lines[index]!.trim() && !/^(```|#{1,4}\s)/.test(lines[index]!) && !ITEM.test(lines[index]!); index++) body.push(lines[index]!)
      blocks.push({ kind: 'paragraph', text: body.join('\n') })
    }
  }
  return blocks
}

function inline(target: HTMLElement, text: string): void {
  for (const part of text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/)) {
    const code = part.length > 2 && part.startsWith('`') && part.endsWith('`')
    const strong = part.length > 4 && part.startsWith('**') && part.endsWith('**')
    if (!code && !strong) { target.append(part); continue }
    const node = document.createElement(code ? 'code' : 'strong')
    node.textContent = code ? part.slice(1, -1) : part.slice(2, -2)
    target.append(node)
  }
}

export function renderMarkdown(source: string): HTMLElement {
  const root = document.createElement('div')
  root.className = 'markdown'
  for (const block of parseBlocks(source)) {
    if (block.kind === 'code') {
      const frame = document.createElement('div')
      const bar = document.createElement('div')
      const copy = document.createElement('button')
      const pre = document.createElement('pre')
      frame.className = 'code-block'
      copy.type = 'button'
      copy.textContent = 'Copy'
      copy.addEventListener('click', () => void navigator.clipboard.writeText(block.text).then(() => { copy.textContent = 'Copied' }))
      bar.append(block.lang || 'text', copy)
      pre.textContent = block.text
      frame.append(bar, pre)
      root.append(frame)
    } else if (block.kind === 'list') {
      const list = document.createElement(block.ordered ? 'ol' : 'ul')
      for (const text of block.items) { const item = document.createElement('li'); inline(item, text); list.append(item) }
      root.append(list)
    } else {
      const node = document.createElement(block.kind === 'heading' ? (`h${Math.min(block.level + 1, 4)}` as 'h2') : 'p')
      inline(node, block.text)
      root.append(node)
    }
  }
  return root
}
