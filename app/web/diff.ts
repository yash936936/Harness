export interface DiffLine { kind: 'same' | 'add' | 'remove'; text: string }
export interface ChangeView { path: string; note: string; lines: DiffLine[] }

const lines = (text: string) => text === '' ? [] : text.replace(/\n$/, '').split('\n')
const mark = (kind: DiffLine['kind']) => (text: string): DiffLine => ({ kind, text })

/**
 * Turn a pending file change into lines. Returns undefined for anything it does not fully understand,
 * so the caller shows the raw input and never hides part of what is being approved.
 */
export function describeChange(tool: string, raw: string): ChangeView | undefined {
  let input: Record<string, unknown>
  try { input = JSON.parse(raw) as Record<string, unknown> } catch { return undefined }
  if (!input || typeof input !== 'object' || typeof input.path !== 'string') return undefined
  const known = tool === 'write_file' ? ['path', 'content', 'confidence'] : ['path', 'old_string', 'new_string', 'replace_all', 'confidence']
  if (!Object.keys(input).every((key) => known.includes(key))) return undefined
  if (tool === 'write_file' && typeof input.content === 'string') {
    return { path: input.path, note: 'New file', lines: lines(input.content).map(mark('add')) }
  }
  if (tool !== 'edit_file' || typeof input.old_string !== 'string' || typeof input.new_string !== 'string') return undefined
  const before = lines(input.old_string)
  const after = lines(input.new_string)
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let end = 0
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  return {
    path: input.path,
    note: input.replace_all === true ? 'Edit every match' : 'Edit',
    lines: [
      ...before.slice(0, start).map(mark('same')),
      ...before.slice(start, before.length - end).map(mark('remove')),
      ...after.slice(start, after.length - end).map(mark('add')),
      ...before.slice(before.length - end).map(mark('same')),
    ],
  }
}
