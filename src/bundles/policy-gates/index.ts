import { Context, Service } from 'cordis'
import { createHash, randomUUID } from 'node:crypto'
import '../session-log/index.js'
import '../tool-registry/index.js'
import { ToolDeniedError, type ToolCallEvent } from '../tool-registry/index.js'
import { BUILTIN_DENY_RULES, collectStrings } from './denylist.js'
import { BUILTIN_SIGNALS } from './signals.js'
import { PolicyError, type ApprovalDecision, type ApprovalRequest, type Decision, type DenyRule, type PolicyConfig, type Signal, type SignalResult } from './types.js'

export * from './types.js'
export { BUILTIN_DENY_RULES, collectStrings, normalizeForMatch, normalizePath } from './denylist.js'
export { BUILTIN_SIGNALS, pathCriticality, diffSize, pathsOf, contentLength } from './signals.js'

declare module 'cordis' {
  interface Context {
    policy: PolicyGates
  }
}

/** The input field a real-fs-write call may carry to report the model's own confidence (0..1). Declare it in the tool's schema. */
export const CONFIDENCE_FIELD = 'confidence'
export const confidenceProperty = { type: 'number', minimum: 0, maximum: 1, description: 'Your own estimate as the model (0 to 1) that this write is correct and safe. This value alone never authorizes a write; independent signals and policy gates still apply.' } as const

function immutableSnapshot<T>(value: T): T {
  const snapshot = structuredClone(value)
  const freeze = (item: unknown): void => {
    if (!item || typeof item !== 'object' || Object.isFrozen(item)) return
    for (const child of Object.values(item as Record<string, unknown>)) freeze(child)
    Object.freeze(item)
  }
  freeze(snapshot)
  return snapshot
}

interface Pending {
  req: ApprovalRequest
  version: number
  settle(d: ApprovalDecision, outcome: 'approved' | 'denied' | 'timeout'): void
}

/**
 * `ctx.policy` — Phase 5.3-5.5. A `tools/pre-execute` hook that applies the policy table to every tool call:
 *   deny-listed (any class)         -> blocked, no override
 *   external-side-effect            -> ALWAYS held for approval, whatever any score says
 *   real-fs-write                   -> allowed if combined confidence >= threshold, else held
 *   sandbox-write                   -> allowed, decision logged, except `run_command`, which is risk-scored
 *   read-only                       -> allowed, no approval step (decision still logged)
 * Combined confidence = MIN(model's self-report, every independent signal). The self-report alone can never allow
 * a write: with no independent signal available, or no valid self-report, the write is held (D-078).
 * Every decision is a `policy.decision` event; holds add `approval.pending` and `approval.resolved`. A decision that cannot
 * be logged fails closed (the registry treats a throwing hook as a denial). Load this AFTER `subagent-scope`, so a call the
 * scope would refuse is refused before anyone is asked to approve it.
 */
export class PolicyGates extends Service {
  static inject = ['log', 'tools', 'egress']

  private readonly root: string
  private readonly threshold: number
  private readonly timeoutMs: number
  private readonly signals: Signal[]
  private readonly rules: DenyRule[]
  private readonly pendingMap = new Map<string, Pending>()

  constructor(ctx: Context, private readonly config: PolicyConfig = {}) {
    super(ctx, 'policy')
    this.root = config.projectRoot ?? process.cwd()
    this.threshold = config.confidenceThreshold ?? 0.8
    if (!(this.threshold >= 0 && this.threshold <= 1)) throw new PolicyError('policy: confidenceThreshold must be between 0 and 1')
    this.timeoutMs = config.approvalTimeoutMs ?? 120_000
    if (!Number.isSafeInteger(this.timeoutMs) || this.timeoutMs < 1 || this.timeoutMs > 2_147_483_647) throw new PolicyError('policy: approvalTimeoutMs must be from 1 to 2147483647 milliseconds')
    this.signals = [...BUILTIN_SIGNALS, ...(config.signals ?? [])]
    this.rules = [...BUILTIN_DENY_RULES, ...(config.extraDenyRules ?? [])]
    if (config.approvalStore && (!config.approvalProjectId?.trim() || !config.approvalOwnerId?.trim())) {
      throw new PolicyError('policy: durable approval storage requires approvalProjectId and approvalOwnerId')
    }
    ctx.on('tools/pre-execute', (ev: ToolCallEvent) => this.gate(ev))
  }

  /** The decision for a call. Pure and synchronous: no logging, no waiting. */
  evaluate(ev: ToolCallEvent): Decision {
    const cls = ev.tool.actionClass
    const strings = collectStrings(ev.input)
    // A command can be split across fields ({ command: 'rm', args: ['-rf', '/'] }): also match the strings joined together.
    if (strings.length > 1) strings.push(strings.join(' '))
    for (const rule of this.rules) {
      const hit = rule.matches(strings)
      if (hit) return { verdict: 'deny', class: cls, rule: rule.id, reason: `deny-listed (${rule.id}): matched ${hit}. This cannot be overridden.` }
    }
    // Harness's own state (skills, settings, credentials) is changed by the person, never by a model's file write.
    const path = (ev.input as { path?: unknown } | null)?.path
    if (cls === 'real-fs-write' && typeof path === 'string' && path.replace(/\\/g, '/').split('/').some((part) => part.replace(/[. ]+$/, '').toLowerCase() === '.harness')) {
      return { verdict: 'deny', class: cls, reason: 'Harness control state cannot be written by a tool' }
    }
    switch (cls) {
      case 'read-only':
        return { verdict: 'allow', class: cls, reason: 'read-only: no approval step' }
      case 'sandbox-write':
        // `run_command` is sandbox-scoped, but the command itself still needs independent risk scoring.
        // Other sandbox-write tools remain autonomous and logged.
        return ev.tool.name === 'run_command'
          ? this.scoreWrite(ev, 'sandbox command')
          : { verdict: 'allow-logged', class: cls, reason: 'sandbox-scoped write: autonomous, logged' }
      case 'external-side-effect':
        return { verdict: 'hold', class: cls, reason: 'external side effect: always requires approval, whatever any confidence score says' }
      case 'real-fs-write':
        if (this.config.holdAllWrites) return { verdict: 'hold', class: cls, reason: 'every file write needs your approval' }
        return this.scoreWrite(ev)
    }
  }

  private scoreWrite(ev: ToolCallEvent, subject = 'real-fs-write'): Decision {
    const cls = ev.tool.actionClass
    const raw = (ev.input as Record<string, unknown> | null)?.[CONFIDENCE_FIELD]
    const self = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= 1 ? raw : null
    const signals: SignalResult[] = []
    // Keep the same mutable signal array in the decision snapshot while it is built.
    const base = { class: cls, self, signals } as const
    for (const s of this.signals) {
      const r = s(ev, { projectRoot: this.root })
      if (r) {
        if (!r || typeof r.name !== 'string' || !r.name.trim() || !Number.isFinite(r.score) || r.score < 0 || r.score > 1) {
          return { ...base, verdict: 'hold', reason: `${subject} held: an independent signal returned an invalid score; only finite values from 0 to 1 are accepted` }
        }
        signals.push(r)
      }
    }
    if (!signals.length) return { ...base, verdict: 'hold', reason: `${subject} held: no independent signal is available for this call, and a self-reported confidence is never enough on its own` }
    if (self === null) return { ...base, verdict: 'hold', reason: `${subject} held: no valid self-reported confidence (a number from 0 to 1) in the call` }
    const score = Math.min(self, ...signals.map((s) => s.score))
    const weakest = signals.reduce((a, b) => (b.score < a.score ? b : a))
    if (score >= this.threshold) return { ...base, verdict: 'allow-logged', score, reason: `${subject} auto-approved: combined score ${score} >= ${this.threshold}` }
    const why = score === self ? `the model's own confidence (${self})` : `${weakest.name} (${weakest.score}${weakest.note ? `: ${weakest.note}` : ''})`
    return { ...base, verdict: 'hold', score, reason: `${subject} held: combined score ${score} < ${this.threshold}, limited by ${why}` }
  }

  private async gate(ev: ToolCallEvent): Promise<void> {
    const d = this.evaluate(ev)
    const sid = ev.sessionId
    await this.ctx.log.append(sid, 'policy.decision', { tool: ev.tool.name, ...d }, ev.actor)
    if (d.verdict === 'deny') throw new ToolDeniedError(d.reason)
    if (d.verdict !== 'hold') return

    const egress = (this.ctx as unknown as { egress?: { redactValue(value: unknown): unknown } }).egress
    const approvalInput = egress ? egress.redactValue(ev.input) : ev.input
    const req: ApprovalRequest = Object.freeze({
      id: `ap-${randomUUID()}`,
      sessionId: sid,
      ...(ev.actor ? { actor: ev.actor } : {}),
      tool: ev.tool.name,
      class: d.class,
      reason: d.reason,
      input: immutableSnapshot(approvalInput),
      ...(d.score !== undefined ? { score: d.score } : {}),
      requestedAt: new Date().toISOString(),
    })
    const expiresAt = new Date(Date.parse(req.requestedAt) + this.timeoutMs).toISOString()
    const persisted = this.config.approvalStore
      ? await this.config.approvalStore.create(this.config.approvalProjectId!, this.config.approvalOwnerId!, req, expiresAt)
      : undefined
    const answer = new Promise<{ d: ApprovalDecision; outcome: 'approved' | 'denied' | 'timeout' }>((resolveAnswer) => {
      let done = false
      const timer = setTimeout(() => {
        void (async () => {
          if (this.config.approvalStore) {
            try { await this.config.approvalStore.expirePending(this.config.approvalProjectId!, this.config.approvalOwnerId!) } catch {}
          }
          this.pendingMap.get(req.id)?.settle({ approve: false, note: `no answer within ${this.timeoutMs} ms` }, 'timeout')
        })()
      }, this.timeoutMs)
      timer.unref?.()
      const finish = (dec: ApprovalDecision, outcome: 'approved' | 'denied' | 'timeout') => {
        if (done) return
        done = true
        clearTimeout(timer)
        this.pendingMap.delete(req.id)
        ev.signal?.removeEventListener('abort', onAbort)
        resolveAnswer({ d: dec, outcome })
      }
      const onAbort = () => {
        void this.settleExternal(req.id, { approve: false, by: 'system:cancel', note: 'tool call was cancelled' })
      }
      this.pendingMap.set(req.id, { req, version: persisted?.version ?? 1, settle: finish })
      ev.signal?.addEventListener('abort', onAbort, { once: true })
      if (ev.signal?.aborted) onAbort()
    })
    // Pending is registered before it is logged or offered, so an approver or a UI can answer immediately.
    try {
      const inputJson = JSON.stringify(req.input)
      if (typeof inputJson !== 'string') throw new PolicyError('policy: approval snapshot is not JSON serializable')
      await this.ctx.log.append(sid, 'approval.pending', {
        id: req.id,
        sessionId: req.sessionId,
        ...(req.actor ? { actor: req.actor } : {}),
        tool: req.tool,
        class: req.class,
        reason: req.reason,
        ...(req.score !== undefined ? { score: req.score } : {}),
        requestedAt: req.requestedAt,
        expiresAt,
        inputBytes: Buffer.byteLength(inputJson, 'utf8'),
        inputSha256: createHash('sha256').update(inputJson, 'utf8').digest('hex'),
      }, ev.actor)
    } catch (e) {
      await this.settleExternal(req.id, { approve: false, by: 'system:audit-failure', note: 'could not log the request' })
      throw e
    }
    if (this.config.approver) {
      void Promise.resolve()
        .then(() => this.config.approver!(req))
        .then(
          (dec) => this.settleExternal(req.id, dec && typeof dec.approve === 'boolean' ? dec : { approve: false, note: 'approver gave no valid answer' }),
          (err) => this.settleExternal(req.id, { approve: false, note: `approver failed: ${err?.message ?? err}` }),
        )
    }
    const { d: dec, outcome } = await answer
    await this.ctx.log.append(sid, 'approval.resolved', { id: req.id, tool: ev.tool.name, outcome, ...(dec.by ? { by: dec.by } : {}), ...(dec.note ? { note: dec.note } : {}) }, ev.actor)
    if (outcome !== 'approved') throw new ToolDeniedError(`approval ${outcome === 'timeout' ? 'timed out' : 'denied'}${dec.note ? `: ${dec.note}` : ''}`)
  }

  private async settleExternal(id: string, dec: ApprovalDecision): Promise<void> {
    const valid = dec && typeof dec.approve === 'boolean' &&
      (dec.by === undefined || (typeof dec.by === 'string' && dec.by.length <= 256)) &&
      (dec.note === undefined || (typeof dec.note === 'string' && dec.note.length <= 2000))
    const safe: ApprovalDecision = valid ? dec : { approve: false, note: 'approver gave an invalid answer' }
    const pending = this.pendingMap.get(id)
    if (!pending) return
    if (this.config.approvalStore) {
      try {
        await this.config.approvalStore.resolve(this.config.approvalProjectId!, this.config.approvalOwnerId!, id, pending.version, {
          approve: safe.approve,
          by: safe.by ?? 'configured-approver',
          ...(safe.note ? { note: safe.note } : {}),
        })
      } catch {
        pending.settle({ approve: false, note: 'could not persist approval decision' }, 'denied')
        return
      }
    }
    pending.settle(safe, safe.approve ? 'approved' : 'denied')
  }

  /** Return one live process-owned approval snapshot for bounded review. */
  pendingApproval(id: string): ApprovalRequest | undefined {
    const pending = this.pendingMap.get(id)
    return pending ? Object.freeze(structuredClone(pending.req)) : undefined
  }

  /** Holds waiting for an answer. */
  pending(): ApprovalRequest[] {
    return [...this.pendingMap.values()].map((p) => Object.freeze(structuredClone(p.req)))
  }


  async approvalPage(options: { limit?: number; cursor?: string } = {}) {
    if (!this.config.approvalStore) return { items: [] as const, pendingCount: 0, nextCursor: undefined }
    await this.config.approvalStore.expirePending(this.config.approvalProjectId!, this.config.approvalOwnerId!)
    const page = await (this.config.approvalStore.pageMetadata ?? this.config.approvalStore.page).call(this.config.approvalStore, this.config.approvalProjectId!, this.config.approvalOwnerId!, { ...options, status: 'pending' })
    return {
      ...page,
      pendingCount: this.pendingMap.size,
      items: page.items.filter((item) => this.pendingMap.has(item.request.id)).map((item) => {
        const live = this.pendingMap.get(item.request.id)!
        return { ...item, request: Object.freeze(structuredClone(live.req)) }
      }),
    }
  }

  async approvalHistory(options: { limit?: number; cursor?: string; status?: 'approved' | 'denied' | 'expired' } = {}) {
    if (!this.config.approvalStore) return { items: [] as const, nextCursor: undefined }
    return this.config.approvalStore.history(this.config.approvalProjectId!, this.config.approvalOwnerId!, options)
  }

  async resolvePersisted(id: string, expectedVersion: number, decision: ApprovalDecision): Promise<void> {
    if (!this.config.approvalStore) throw new PolicyError('policy: durable approval storage is not configured')
    const p = this.pendingMap.get(id)
    if (!p) throw new PolicyError(`policy: no active pending approval "${id}"`)
    if (p.version !== expectedVersion) throw new PolicyError('policy: stale approval version')
    if (!decision || typeof decision.approve !== 'boolean' ||
        (decision.by !== undefined && (typeof decision.by !== 'string' || decision.by.length > 256)) ||
        (decision.note !== undefined && (typeof decision.note !== 'string' || decision.note.length > 2000))) {
      throw new PolicyError('policy: approval decision must contain a boolean approve and bounded optional by/note strings')
    }
    await this.config.approvalStore.resolve(this.config.approvalProjectId!, this.config.approvalOwnerId!, id, expectedVersion, {
      approve: decision.approve,
      by: decision.by ?? 'local-user',
      ...(decision.note ? { note: decision.note } : {}),
    })
    p.settle(decision, decision.approve ? 'approved' : 'denied')
  }

  resolve(id: string, decision: ApprovalDecision): void {
    if (this.config.approvalStore) throw new PolicyError('policy: use resolvePersisted() when durable approval storage is configured')
    const p = this.pendingMap.get(id)
    if (!p) throw new PolicyError(`policy: no pending approval "${id}"`)
    if (!decision || typeof decision.approve !== 'boolean' ||
        (decision.by !== undefined && typeof decision.by !== 'string') ||
        (decision.note !== undefined && typeof decision.note !== 'string') ||
        (decision.by !== undefined && decision.by.length > 256) ||
        (decision.note !== undefined && decision.note.length > 2000)) {
      throw new PolicyError('policy: approval decision must contain a boolean approve and bounded optional by/note strings')
    }
    p.settle(decision, decision.approve ? 'approved' : 'denied')
  }
}

export const name = 'bundle-policy-gates'
export function apply(ctx: Context, config: PolicyConfig = {}) {
  ctx.plugin(PolicyGates, config)
}
