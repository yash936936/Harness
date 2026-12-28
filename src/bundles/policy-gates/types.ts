import type { ActionClass, ToolCallEvent } from '../tool-registry/index.js'

/** `allow`: runs, no step. `allow-logged`: runs; the decision is logged with its reasons. `hold`: waits for an approval. `deny`: blocked, no override. */
export type Verdict = 'allow' | 'allow-logged' | 'hold' | 'deny'

export interface SignalResult {
  name: string
  /** 0 (risky) .. 1 (safe). */
  score: number
  note?: string
}

/** An INDEPENDENT risk signal: computed from the call itself, never from what the model says about it. Return undefined when not applicable. */
export type Signal = (ev: ToolCallEvent, env: { projectRoot: string }) => SignalResult | undefined

export interface Decision {
  verdict: Verdict
  class: ActionClass
  reason: string
  /** Combined confidence for real-fs-write and sandbox `run_command`: the MINIMUM of the self-report and every independent signal. */
  score?: number
  /** The model's own report, if it gave a valid one. */
  self?: number | null
  signals?: SignalResult[]
  /** The deny rule that matched (deny only). */
  rule?: string
}

export interface ApprovalRequest {
  id: string
  sessionId: string
  actor?: string
  tool: string
  class: ActionClass
  reason: string
  input: unknown
  score?: number
  requestedAt: string
}

export interface ApprovalDecision {
  approve: boolean
  by?: string
  note?: string
}

export interface DenyRule {
  id: string
  description: string
  /** Returns a short description of what matched, or undefined. Gets every string found in the call's input. */
  matches(strings: string[]): string | undefined
}

export interface PolicyConfig {
  /** Paths are judged relative to this. Default: `process.cwd()`. */
  projectRoot?: string
  /** A real-fs-write or sandbox `run_command` is auto-allowed only if its combined score is at least this. Default 0.8. */
  confidenceThreshold?: number
  /** How long a hold waits before it is denied. Default 120000 ms. A hold nobody answers is a denial, never an allow. */
  approvalTimeoutMs?: number
  /** Called when a hold is created. Optional: `ctx.policy.resolve()` also settles one. A throw or a missing answer is a denial. */
  approver?: (req: ApprovalRequest) => Promise<ApprovalDecision> | ApprovalDecision
  /** Extra independent signals, added to the built-in path-criticality and diff-size signals. */
  signals?: Signal[]
  /** Extra deny rules, added to the built-ins. Built-ins cannot be removed. */
  extraDenyRules?: DenyRule[]
  /** Optional durable inbox; only approvals owned by this process are exposed or resolvable. */
  approvalStore?: ApprovalPersistenceStore
  approvalProjectId?: string
  approvalOwnerId?: string
}

export class PolicyError extends Error {
  override name = 'PolicyError'
}
export interface PersistedApprovalRecord {
  request: ApprovalRequest
  ownerId: string
  status: 'pending' | 'approved' | 'denied' | 'expired'
  expiresAt: string
  decision?: { approve: boolean; by: string; note?: string; decidedAt: string }
  createdAt: string
  updatedAt: string
  version: number
}

export interface ApprovalPersistenceStore {
  create(projectId: string, ownerId: string, request: ApprovalRequest, expiresAt: string): Promise<PersistedApprovalRecord>
  page(projectId: string, ownerId: string, options?: { limit?: number; cursor?: string; status?: PersistedApprovalRecord['status'] }): Promise<{ items: readonly PersistedApprovalRecord[]; nextCursor?: string }>
  pageMetadata?(projectId: string, ownerId: string, options?: { limit?: number; cursor?: string; status?: PersistedApprovalRecord['status'] }): Promise<{ items: readonly PersistedApprovalRecord[]; nextCursor?: string }>
  history(projectId: string, ownerId: string, options?: { limit?: number; cursor?: string; status?: 'approved' | 'denied' | 'expired' }): Promise<{ items: readonly PersistedApprovalRecord[]; nextCursor?: string }>  readContentPage?(projectId: string, ownerId: string, id: string, offset: number, limit: number): Promise<ApprovalContentPage | undefined>
  resolve(projectId: string, ownerId: string, id: string, expectedVersion: number, decision: { approve: boolean; by: string; note?: string }): Promise<PersistedApprovalRecord>
  expirePending(projectId: string, ownerId: string): Promise<PersistedApprovalRecord[]>
}

