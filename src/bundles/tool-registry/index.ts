import { Context, Service } from 'cordis'
import Ajv from 'ajv'
import { isDeepStrictEqual } from 'node:util'
import '../session-log/index.js'
import {
  ToolDeniedError,
  ToolRegistrationError,
  type ToolActivitySummary,
  type ToolCallEvent,
  type ToolContext,
  type ToolDefinition,
  type ToolInfo,
  type ToolResult,
  type ToolResultEvent,
} from './types.js'

export * from './types.js'

export interface ToolRegistryConfig {
  /** Tool output longer than this is truncated before the model or log sees it. */
  maxOutputChars?: number
}

declare module 'cordis' {
  interface Context {
    tools: ToolRegistry
  }
  interface Events {
    /** Serial. Throw `ToolDeniedError` to block. Any other throw also blocks (fail closed). */
    'tools/pre-execute'(ev: ToolCallEvent): void | Promise<void>
    /** Serial. May mutate `ev.result` (e.g. redaction). A throw replaces the result with an error. */
    'tools/post-execute'(ev: ToolResultEvent): void | Promise<void>
  }
}

const NAME_RE = /^[A-Za-z0-9_-]{1,64}$/
const ACTION_CLASSES = new Set(['read-only', 'sandbox-write', 'real-fs-write', 'external-side-effect'])

interface Entry {
  def: ToolDefinition
  validate: (input: unknown) => boolean
  errors: () => string
}

/**
 * `ctx.tools` — tools self-register; there is no central list.
 *
 * This is also the single choke point every tool call goes through, which is
 * why logging and the `tools/pre-execute` / `tools/post-execute` hooks live
 * here: a call path that skipped them would bypass policy and the audit trail.
 */
export class ToolRegistry extends Service {
  static inject = ['log']

  private entries = new Map<string, Entry>()
  private readonly recentActivity: ToolActivitySummary[] = []
  private readonly maxActivityEntries = 100
  private ajv = new Ajv({ strict: false })
  private maxOutput: number

  constructor(ctx: Context, config: ToolRegistryConfig = {}) {
    super(ctx, 'tools')
    this.maxOutput = config.maxOutputChars ?? 50_000
    if (!Number.isSafeInteger(this.maxOutput) || this.maxOutput < 1) throw new ToolRegistrationError('tool registry: maxOutputChars must be a positive safe integer')
  }

  /** Register a tool. Returns a disposer; call it inside `ctx.effect` so it unregisters with its plugin. */
  register(def: ToolDefinition): () => void {
    if (!def || typeof def !== 'object') throw new ToolRegistrationError('tool definition must be an object')
    if (!NAME_RE.test(def.name)) throw new ToolRegistrationError(`invalid tool name ${JSON.stringify(def.name)} (use 1-64 of A-Z a-z 0-9 _ -)`)
    if (!def.description?.trim()) throw new ToolRegistrationError(`tool "${def.name}": description is required`)
    if (!ACTION_CLASSES.has(def.actionClass)) throw new ToolRegistrationError(`tool "${def.name}": actionClass must be one of ${[...ACTION_CLASSES].join(', ')}`)
    if (typeof def.execute !== 'function') throw new ToolRegistrationError(`tool "${def.name}": execute must be a function`)
    if (def.inputSchema?.['type'] !== 'object') throw new ToolRegistrationError(`tool "${def.name}": inputSchema must have type "object"`)
    if (this.entries.has(def.name)) {
      throw new ToolRegistrationError(`tool "${def.name}" is already registered; refusing to overwrite`)
    }
    let frozenDef: ToolDefinition
    let validate: ReturnType<Ajv['compile']>
    try {
      frozenDef = deepFreeze({ ...def, inputSchema: structuredClone(def.inputSchema) })
      validate = this.ajv.compile(frozenDef.inputSchema)
    } catch (e: any) {
      throw new ToolRegistrationError(`tool "${def.name}": invalid inputSchema (${e?.message ?? e})`)
    }
    const entry: Entry = {
      def: frozenDef,
      validate: (i) => validate(i) as boolean,
      errors: () => this.ajv.errorsText(validate.errors, { dataVar: 'input' }),
    }
    this.entries.set(def.name, entry)
    return () => {
      if (this.entries.get(def.name) === entry) this.entries.delete(def.name)
    }
  }

  has(name: string): boolean {
    return this.entries.has(name)
  }

  list(limit?: number): ToolInfo[] {
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 1 || limit > 1_000)) {
      throw new RangeError('tool list limit must be an integer from 1 to 1000')
    }
    const result: ToolInfo[] = []
    for (const entry of this.entries.values()) {
      result.push(info(entry.def))
      if (limit !== undefined && result.length >= limit) break
    }
    return result
  }

  /** Return newest-first, bounded process-local activity metadata without tool inputs or outputs. */
  activity(limit = 50): ToolActivitySummary[] {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > this.maxActivityEntries) {
      throw new RangeError(`tool activity limit must be an integer from 1 to ${this.maxActivityEntries}`)
    }
    return this.recentActivity.slice(-limit).reverse().map((entry) => ({ ...entry }))
  }

  /**
   * Execute a tool. Tool-level failures (unknown tool, bad input, denial, the
   * tool throwing) come back as `{ ok: false }` so the model can see and
   * recover from them; they never throw. Only infrastructure failures do
   * (e.g. the session log can't be written), because a call that can't be
   * logged must not run and a result that can't be logged must not be returned.
   */
  async call(name: string, input: unknown, tctx: ToolContext): Promise<ToolResult> {
    const { sessionId, actor } = tctx
    tctx.signal?.throwIfAborted()
    const log = this.ctx.log

    await log.append(sessionId, 'tool.call', { name, input }, actor)
    let actionClass: ToolInfo['actionClass'] | undefined = this.entries.get(name)?.def.actionClass

    const finish = async (result: ToolResult): Promise<ToolResult> => {
      await log.append(sessionId, 'tool.result', { name, ...result }, actor)
      this.recordActivity(name, actionClass, result)
      return result
    }
    const fail = (errorKind: NonNullable<ToolResult['errorKind']>, content: string) => finish({ ok: false, content, errorKind })

    // D-068: a caller that was offered a specific tool list may only call from it. Checked before
    // the unknown-tool branch so the reply names only the offered tools, never the whole registry.
    if (tctx.allowedTools && !tctx.allowedTools.includes(name)) {
      const offered = tctx.allowedTools.join(', ') || 'none'
      const kind = this.entries.has(name) ? 'denied' : 'unknown_tool'
      return fail(kind, `Tool "${name}" is not available in this run. Available tools: ${offered}.`)
    }

    const entry = this.entries.get(name)
    if (!entry) {
      const avail = this.list().map((t) => t.name).join(', ') || 'none'
      return fail('unknown_tool', `Unknown tool "${name}". Available tools: ${avail}.`)
    }

    actionClass = entry.def.actionClass
    let normalizedInput = input
    if (entry.def.normalizeInput) {
      try {
        normalizedInput = entry.def.normalizeInput(structuredClone(input))
      } catch (e: any) {
        return fail('invalid_input', `Invalid input for tool "${name}": ${e?.message ?? String(e)}.`)
      }
      // Keep the original model payload in tool.call and record the canonical form separately.
      // This preserves forensic evidence while making the exact policy/execution input auditable.
      if (!isDeepStrictEqual(input, normalizedInput)) {
        await log.append(sessionId, 'tool.input.normalized', { name, input: normalizedInput }, actor)
      }
    }

    if (!entry.validate(normalizedInput)) return fail('invalid_input', `Invalid input for tool "${name}": ${entry.errors()}.`)

    // Enforce required call order at the registry choke point, before any policy hook can prompt or approve an out-of-order action.
    if (tctx.requiredToolSequence) {
      const { tools, state } = tctx.requiredToolSequence
      if (!Array.isArray(tools) || !state || !Number.isSafeInteger(state.nextIndex) || state.nextIndex < 0 || state.nextIndex > tools.length || Object.isFrozen(state)) {
        return fail('denied', 'Invalid required tool sequence state; refusing the call.')
      }
      const expected = tools[state.nextIndex]
      if (expected === undefined) return fail('denied', `All required tool calls are complete; refusing extra call to "${name}".`)
      if (name !== expected) return fail('denied', `Required tool order: expected "${expected}" before "${name}".`)
      // A valid call attempt counts even when a later policy hook denies the action.
      state.nextIndex++
    }

    const tool = info(entry.def)
    const frozen = deepFreeze(structuredClone(normalizedInput))
    const callEv: ToolCallEvent = deepFreeze({ sessionId, ...(actor ? { actor } : {}), ...(tctx.signal ? { signal: tctx.signal } : {}), tool, input: frozen })

    try {
      await this.ctx.serial('tools/pre-execute', callEv)
    } catch (e: any) {
      const why = e?.message ?? String(e)
      if (e instanceof ToolDeniedError) return fail('denied', `Tool "${name}" was blocked: ${why}`)
      return fail('denied', `Tool "${name}" was blocked because a pre-execute hook failed: ${why}`)
    }

    tctx.signal?.throwIfAborted()

    let result: ToolResult
    try {
      const out = await entry.def.execute(frozen, { sessionId, ...(actor ? { actor } : {}), ...(tctx.signal ? { signal: tctx.signal } : {}) })
      result = { ok: true, content: this.render(out) }
    } catch (e: any) {
      result = { ok: false, errorKind: 'execution', content: this.truncate(`Tool "${name}" failed: ${e?.message ?? String(e)}`) }
    }

    const postEv: ToolResultEvent = { ...callEv, result }
    try {
      await this.ctx.serial('tools/post-execute', postEv)
      result = postEv.result
    } catch (e: any) {
      // Fail closed: don't let unscanned output through if a post hook broke.
      result = { ok: false, errorKind: 'denied', content: `Tool "${name}" result withheld because a post-execute hook failed: ${e?.message ?? String(e)}` }
    }
    return finish(result)
  }

  private recordActivity(name: string, actionClass: ToolInfo['actionClass'] | undefined, result: ToolResult): void {
    const entry: ToolActivitySummary = Object.freeze({
      timestamp: new Date().toISOString(),
      tool: name.slice(0, 64),
      ...(actionClass ? { actionClass } : {}),
      outcome: result.ok ? 'success' : 'failure',
      ...(result.errorKind ? { errorKind: result.errorKind } : {}),
    })
    this.recentActivity.push(entry)
    if (this.recentActivity.length > this.maxActivityEntries) this.recentActivity.shift()
  }

  private render(out: unknown): string {
    if (typeof out === 'string') return this.truncate(out)
    if (out === undefined) return ''
    try {
      const rendered = stringifyBoundedJson(out, this.maxOutput)
      return rendered.truncated ? `${rendered.text}\n[output truncated]` : rendered.text
    } catch {
      const kind = out !== null && typeof out === 'object' ? 'object' : typeof out
      return this.truncate(`[unserializable ${kind} output]`)
    }
  }

  private truncate(s: string): string {
    return s.length > this.maxOutput ? `${s.slice(0, this.maxOutput)}\n[output truncated: ${s.length - this.maxOutput} more characters]` : s
  }
}


/**
 * Serialize JSON-compatible tool output without first materializing the whole
 * JSON string. Stop visiting values once the output budget is exhausted.
 *
 * The traversal is deliberately bounded by both characters and nodes/depth.
 * Non-plain objects use a bounded placeholder in ToolRegistry.render rather than
 * invoking arbitrary toJSON or toString methods that may allocate unbounded results.
 */
function stringifyBoundedJson(value: unknown, maxChars: number): { text: string; truncated: boolean } {
  let text = ''
  let truncated = false
  let visited = 0
  const active = new WeakSet<object>()
  const maxNodes = 10_000
  const maxDepth = 32

  const append = (part: string): boolean => {
    const remaining = maxChars - text.length
    if (remaining <= 0) {
      truncated = true
      return false
    }
    if (part.length > remaining) {
      text += part.slice(0, remaining)
      truncated = true
      return false
    }
    text += part
    return true
  }

  const appendQuoted = (value: string): boolean => {
    const remaining = maxChars - text.length
    const clipped = value.length > Math.max(0, remaining - 2)
      ? value.slice(0, Math.max(0, remaining - 2))
      : value
    const ok = append(JSON.stringify(clipped))
    if (clipped.length < value.length) truncated = true
    return ok && clipped.length === value.length
  }

  const write = (current: unknown, depth: number, inArray = false): boolean => {
    visited++
    if (visited > maxNodes) {
      truncated = true
      appendQuoted('[node limit]')
      return false
    }
    if (depth > maxDepth) {
      truncated = true
      appendQuoted('[depth limit]')
      return false
    }
    if (current === null) return append('null')

    switch (typeof current) {
      case 'string':
        return appendQuoted(current)
      case 'number':
        return append(Number.isFinite(current) ? String(current) : 'null')
      case 'boolean':
        return append(current ? 'true' : 'false')
      case 'undefined':
      case 'function':
      case 'symbol':
        return inArray ? append('null') : true
      case 'bigint':
        throw new TypeError('Do not know how to serialize a BigInt')
      case 'object':
        break
    }

    if (current instanceof Date) {
      const time = Date.prototype.getTime.call(current)
      return Number.isNaN(time) ? append('null') : appendQuoted(Date.prototype.toISOString.call(current))
    }
    const prototype = Object.getPrototypeOf(current)
    if (!Array.isArray(current) && prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('Only plain objects and arrays use bounded JSON serialization')
    }
    if (active.has(current)) throw new TypeError('Converting circular structure to JSON')
    active.add(current)
    try {
      if (Array.isArray(current)) {
        if (!append('[')) return false
        for (let i = 0; i < current.length; i++) {
          if (i > 0 && !append(',')) return false
          if (!write(current[i], depth + 1, true)) return false
        }
        return append(']')
      }

      if (!append('{')) return false
      let first = true
      for (const key in current) {
        if (!Object.hasOwn(current, key)) continue
        const item = (current as Record<string, unknown>)[key]
        if (item === undefined || typeof item === 'function' || typeof item === 'symbol') continue
        if (!first && !append(',')) return false
        if (!appendQuoted(key) || !append(':') || !write(item, depth + 1)) return false
        first = false
      }
      return append('}')
    } finally {
      active.delete(current)
    }
  }

  write(value, 0)
  return { text, truncated }
}

function info(d: ToolDefinition): ToolInfo {
  return deepFreeze({ name: d.name, description: d.description, inputSchema: structuredClone(d.inputSchema), actionClass: d.actionClass })
}

function deepFreeze<T>(v: T): T {
  if (typeof AbortSignal !== 'undefined' && v instanceof AbortSignal) return v
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const k of Object.keys(v as object)) deepFreeze((v as any)[k])
  }
  return v
}

export const name = 'bundle-tool-registry'
export function apply(ctx: Context, config: ToolRegistryConfig = {}) {
  ctx.plugin(ToolRegistry, config)
}
