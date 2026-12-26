/**
 * What kind of side effect a tool has. `bundle-policy-gates` (Phase 5) gates on
 * this, so it is REQUIRED at registration: an unclassified tool can't exist.
 * (`deny-listed` is a verdict on a specific action, not a property of a tool.)
 */
export type ActionClass = 'read-only' | 'sandbox-write' | 'real-fs-write' | 'external-side-effect'

export interface RequiredToolSequence {
  tools: readonly string[]
  state: { nextIndex: number }
}

export interface ToolContext {
  sessionId: string
  actor?: string
  /**
   * The tools this caller was offered. When present, `ToolRegistry.call` refuses any other
   * name (D-068): offering a model a list of tools is not enough if a call for a tool outside
   * the list still runs. Absent means no restriction, as before.
   */
  allowedTools?: readonly string[]
  /** Ordered tool-call attempts enforced before policy hooks and execution. */
  requiredToolSequence?: RequiredToolSequence
  /** Cancellation signal from the owning agent turn. */
  signal?: AbortSignal
}

export interface ToolDefinition<I = any> {
  /** 1-64 chars of [A-Za-z0-9_-] (the intersection of what model APIs accept). */
  name: string
  description: string
  /** JSON Schema (must describe an object). Compiled at registration. */
  inputSchema: Record<string, unknown>
  actionClass: ActionClass
  /**
   * Optional pure compatibility normalizer for model-produced input. It runs before
   * JSON Schema validation; the normalized value is what policy hooks and execute receive.
   * Unknown fields must be preserved so the strict schema can reject them.
   */
  normalizeInput?(input: unknown): unknown
  execute(input: I, ctx: ToolContext): Promise<unknown> | unknown
}

/** Public, serialisable view of a tool. Structurally a superset of model-adapter's `ToolSpec`. */
export interface ToolInfo {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  actionClass: ActionClass
}

export type ToolErrorKind = 'unknown_tool' | 'invalid_input' | 'denied' | 'execution' | 'output'

/** Bounded process-local metadata for one completed tool call. Never contains inputs or outputs. */
export interface ToolActivitySummary {
  timestamp: string
  tool: string
  actionClass?: ActionClass
  outcome: 'success' | 'failure'
  errorKind?: ToolErrorKind
}

export interface ToolResult {
  ok: boolean
  /** What the model sees. Always a string. */
  content: string
  errorKind?: ToolErrorKind
}

export interface ToolCallEvent {
  sessionId: string
  actor?: string
  tool: ToolInfo
  /** Deep-frozen copy: hooks can read but not alter what will execute. */
  input: unknown
  signal?: AbortSignal
}

export interface ToolResultEvent extends ToolCallEvent {
  /** Mutable on purpose: post-execute hooks may redact `content`. */
  result: ToolResult
}

/** Throw from a `tools/pre-execute` listener to block the call. */
export class ToolDeniedError extends Error {
  override name = 'ToolDeniedError'
}

/** Programmer errors at registration time (bad name, duplicate, bad schema). */
export class ToolRegistrationError extends Error {
  override name = 'ToolRegistrationError'
}
