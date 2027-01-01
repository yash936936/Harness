import { describe, expect, it } from 'vitest'
import { describeChange } from '../app/web/diff'

describe('pending change view', () => {
  it('shows only the changed lines of an edit as removed and added', () => {
    const view = describeChange('edit_file', JSON.stringify({ path: 'a.js', old_string: 'x\na - b\ny', new_string: 'x\na + b\ny' }))
    expect(view?.lines.map((line) => `${line.kind}:${line.text}`)).toEqual(['same:x', 'remove:a - b', 'add:a + b', 'same:y'])
  })

  it('shows a new file as added lines', () => {
    expect(describeChange('write_file', '{"path":"n.txt","content":"one\\ntwo\\n"}')?.lines).toHaveLength(2)
  })

  it('falls back to raw input rather than hide anything', () => {
    expect(describeChange('write_file', '{"path":"n","content":"x","mode":"0777"}')).toBeUndefined()
    expect(describeChange('run_command', '{"path":"n"}')).toBeUndefined()
    expect(describeChange('edit_file', 'not json')).toBeUndefined()
  })
})
