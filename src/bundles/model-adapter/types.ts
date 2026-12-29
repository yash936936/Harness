/** Content blocks, shaped so native tool-use (Phase 1.5) needs no interface change. */
export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; toolUseId: string; content: string; isError?: boolean }

export interface Message {
  role: 'user' | 'assistant'
  content: string | ContentBlock[]
}

export interface ToolSpec {
  name: string
  description: string
  /** JSON Schema for the tool input. */
  inputSchema: Record<string, unknown>
}

export interface ModelRoutingHints {
  readonly taskCategory?: 'routine' | 'development' | 'debugging' | 'research' | 'architecture' | 'security-review' | 'summarization' | 'monitoring'
  readonly role?: 'planner' | 'researcher' | 'coder' | 'reviewer' | 'executor' | 'monitor' | 'summarizer'
  readonly complexity?: 'low' | 'medium' | 'high'
  readonly risk?: 'low' | 'medium' | 'high' | 'critical'
  readonly dataSensitivity?: 'public' | 'internal' | 'confidential' | 'restricted'
  readonly minimumTier?: 'small' | 'medium' | 'large'
  readonly maximumTier?: 'small' | 'medium' | 'large'
  readonly userTierOverride?: 'small' | 'medium' | 'large'
}

export interface CompletionRequest {
  /**
   * REQUIRED on purpose: the adapter logs every request/response to this
   * session, so "model-visible = logged" is structural, not a convention.
   */
  sessionId: string
  /** Explicit logical task identity for shared task-scope budgets. Never inferred from sessionId. */
  taskId?: string
  messages: Message[]
  system?: string
  tools?: ToolSpec[]
  /** Overrides the provider's configured model for this call. */
  model?: string
  maxTokens?: number
  temperature?: number
  /**
   * Ask the provider to constrain its reply to this JSON Schema (constrained decoding). A request, not a
   * guarantee: a provider that cannot do it ignores it, so the caller must still validate the reply.
   * Ollama sends it as `format`; no other provider uses it yet.
   */
  jsonSchema?: Record<string, unknown>
  /** Optional deterministic routing hints; they never grant tools or provider consent. */
  routing?: ModelRoutingHints
  /** Named provider registered on ctx.llm; defaults to the service default. */
  provider?: string
  /** Attribution for the session log (agent id, bundle name). */
  actor?: string
}

export interface ToolCall {
  id: string
  name: string
  input: unknown
}

export type StopReason = 'end_turn' | 'tool_use' | 'max_tokens' | 'other'

export interface CompletionResponse {
  provider: string
  model: string
  /** Concatenated text blocks. */
  text: string
  content: ContentBlock[]
  toolCalls: ToolCall[]
  stopReason: StopReason
  usage: { inputTokens: number; outputTokens: number }
  /** Set only when tool calls were recovered from the reply TEXT because the model did not use the tool-call channel (Ollama `textToolCalls`, D-067). */
  recoveredToolCalls?: number
}

/** What a provider receives: the request minus routing/logging fields. */
export type ProviderRequest = Omit<CompletionRequest, 'sessionId' | 'provider' | 'actor' | 'routing'>

/** Where a provider sends what the model sees. Used for consent and the egress log (D-022). */
export interface EgressInfo {
  host: string
  /** False only for loopback. LAN and cloud hosts are remote: the data leaves this machine. */
  remote: boolean
}

/** The whole plug-and-play contract. A new provider implements only this. */
export interface LLMProvider {
  /** Required: every provider must declare its data destination so consent cannot be skipped by omission. */
  readonly egress: EgressInfo
  complete(req: ProviderRequest, signal?: AbortSignal): Promise<Omit<CompletionResponse, 'provider'>>
  /**
   * Optional. Model IDs the provider's own host currently knows about (e.g.
   * `GET /api/tags` for Ollama, `GET /models` for an OpenAI-compatible host).
   * Informational only - used by the connection test (1B.2) alongside the
   * tiny probe call, never as a substitute for it: a model can be listed and
   * still fail to actually respond, and a host with no listing endpoint (or
   * one that fails) can still complete a real call.
   */
  listModels?(signal?: AbortSignal): Promise<string[]>
}

export type LLMErrorKind =
  | 'config'
  | 'auth'
  /** Per-minute limit or provider congestion. Retryable after a delay. */
  | 'rate_limit'
  /** Daily or plan quota used up. Retrying does not help until the quota resets. */
  | 'quota'
  /** Out of credit or negative balance (HTTP 402). */
  | 'payment'
  /** A remote provider was called without egress consent (D-022). Nothing was sent. */
  | 'consent'
  /** The harness's own budget (requests/tokens per task, session or day) is spent. Nothing was sent. Not retryable, and no other provider will help. */
  | 'budget'
  | 'invalid_request'
  | 'server'
  | 'network'
  | 'timeout'
  | 'unknown'

export class LLMError extends Error {
  override name = 'LLMError'
  /** Server-suggested wait before retrying, when the provider sent one. */
  public retryAfterMs?: number
  constructor(
    public kind: LLMErrorKind,
    message: string,
    public provider: string,
    public status?: number,
    opts: { retryAfterMs?: number } = {},
  ) {
    super(message)
    if (opts.retryAfterMs !== undefined) this.retryAfterMs = opts.retryAfterMs
  }
  /** Caller policy hint only; the adapter itself does not retry. */
  get retryable() {
    return this.kind === 'rate_limit' || this.kind === 'server' || this.kind === 'network' || this.kind === 'timeout'
  }
}
