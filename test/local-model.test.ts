import { describe, expect, it } from 'vitest'
import { listLocalModels, localOrigin } from '../src/server/local-model.js'
import { parseCommand } from '../app/web/commands'

describe('local model setup', () => {
  it('accepts only addresses on this machine', () => {
    expect(localOrigin('http://localhost:11434/x', 'd')).toBe('http://localhost:11434')
    expect(localOrigin('', 'd')).toBe('d')
    for (const bad of ['http://example.com', 'http://127.0.0.1.evil.test', 'https://10.0.0.2', 'http://a:b@localhost', 'file:///etc']) expect(localOrigin(bad, 'd')).toBeUndefined()
  })

  it('reads both model list formats', async () => {
    const reply = (body: unknown) => (async () => new Response(JSON.stringify(body))) as typeof fetch
    expect(await listLocalModels('ollama', 'http://127.0.0.1:1', reply({ models: [{ name: 'a' }] }))).toEqual(['a'])
    expect(await listLocalModels('lmstudio', 'http://127.0.0.1:1', reply({ data: [{ id: 'b' }] }))).toEqual(['b'])
  })

  it('tells commands from messages', () => {
    expect(parseCommand('/model ollama')).toEqual({ name: 'model', argument: 'ollama' })
    expect(parseCommand('/src/a.ts is broken')).toBeUndefined()
    expect(parseCommand('fix /help text')).toBeUndefined()
  })
})
