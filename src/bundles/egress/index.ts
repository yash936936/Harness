import { Context, Service } from 'cordis'
import { isIP } from 'node:net'
import { MemoryConsentStore } from './store.js'
import { EgressError, type ConsentRecord, type ConsentStore, type EgressStatus } from './types.js'

export * from './types.js'
export { FileConsentStore, MemoryConsentStore } from './store.js'

export interface EgressConfig {
  /**
   * Required. Consent is tracked per project, never globally — a project
   * with no record sends nothing, whatever any other setting says (D-029).
   */
  projectId: string
  /** Where consent decisions persist. Default: in-memory (lost on restart). */
  consentStore?: ConsentStore
  /** Hostnames a remote call may reach. Empty (default) allows none. */
  allowedHosts?: string[]
  /** Named secret values to strip from any outbound payload before it is sent or logged. */
  secrets?: Record<string, string>
}

declare module 'cordis' {
  interface Context {
    egress: EgressPolicy
  }
}

/**
 * `ctx.egress` — 1B.1. This is the mandatory gate in front of any call that
 * leaves the machine: per-project consent (persisted, opt-in, never on by
 * default), an endpoint allowlist, and redaction of known secret values.
 *
 * This bundle is booted unconditionally by every profile, `profile-minimal`
 * included (D-029) — it is not a config toggle on `bundle-model-adapter`,
 * it is a dependency `bundle-model-adapter` cannot start without
 * (`LLMService.static inject` includes `'egress'`). "Guardrails are
 * disableable in profile-minimal" (D-006) covers `policy-gates` only;
 * egress controls are structural, not a runtime flag a sub-agent could flip.
 *
 * Not a full "secrets proxy" in the sense of holding provider API keys —
 * those already never enter this pipeline (a provider's key lives in its
 * own private config, added to the request only at the HTTP layer inside
 * `send()`, never part of `CompletionRequest`/`ProviderRequest`, so it was
 * already structurally excluded from the session log and any prompt before
 * this bundle existed - see D-022). What this bundle adds is redaction of
 * *other* secrets that could ride along inside message content or tool
 * output (a seeded fake credential in a file being read, for example):
 * register the value once, and it is scrubbed from every outbound payload
 * and every session-log entry built from that payload, by construction.
 */
export class EgressPolicy extends Service {
  private readonly projectId: string
  private readonly store: ConsentStore
  private readonly allowedHosts: Set<string>
  private readonly secrets: Map<string, string>

  constructor(ctx: Context, config: EgressConfig) {
    super(ctx, 'egress')
    if (typeof config?.projectId !== 'string' || !config.projectId.trim() || config.projectId.length > 256 || config.projectId.includes('\0')) {
      throw new EgressError('config', 'egress: `projectId` is required - consent is tracked per project, not globally')
    }
    this.projectId = config.projectId
    this.store = config.consentStore ?? new MemoryConsentStore()
    this.allowedHosts = new Set(config.allowedHosts ?? [])
    this.secrets = new Map(Object.entries(config.secrets ?? {}).filter(([, v]) => !!v))
    // SEC-01: whenever a session log is present, every event it stores passes through redact().
    // `inject` here activates only when `log` exists, so egress does not itself require it.
    ctx.inject(['log'], (c) => {
      c.effect(() => c.log.addRedactor((v) => this.redactValue(v)))
    })
  }

  /** Add a secret value to redact. A no-op for an empty/undefined value (nothing to match). */
  registerSecret(name: string, value: string | undefined): void {
    if (value) this.secrets.set(name, value)
  }

  /** Replace every occurrence of every registered secret value with `[redacted:<name>]`. */
  redact(text: string): string {
    let out = text
    // Replace longer values first so a shorter registered prefix cannot expose the suffix of a longer secret.
    for (const [name, value] of [...this.secrets].sort((a, b) => b[1].length - a[1].length)) out = out.split(value).join(`[redacted:${name}]`)
    return out
  }

  /** Recursively redact every string leaf of a JSON-shaped value. Used on outbound request bodies. */
  redactValue<T>(value: T): T {
    if (typeof value === 'string') return this.redact(value) as unknown as T
    // Dates and other objects with a JSON form are redacted via that form, matching what is stored.
    if (value && typeof value === 'object' && typeof (value as any).toJSON === 'function') {
      return this.redactValue((value as any).toJSON()) as unknown as T
    }
    if (Array.isArray(value)) return value.map((v) => this.redactValue(v)) as unknown as T
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [this.redact(k), this.redactValue(v)])) as unknown as T
    }
    return value
  }

  async hasConsent(): Promise<boolean> {
    const record = await this.store.get(this.projectId)
    return record?.consented === true
  }

  async grantConsent(): Promise<ConsentRecord> {
    const record: ConsentRecord = { projectId: this.projectId, consented: true, decidedAt: new Date().toISOString() }
    await this.store.set(record)
    return record
  }

  async revokeConsent(): Promise<ConsentRecord> {
    const record: ConsentRecord = { projectId: this.projectId, consented: false, decidedAt: new Date().toISOString() }
    await this.store.set(record)
    return record
  }

  /** Read-only snapshot for `doctor` (1B.2): current consent record plus the endpoint allowlist. Never mutates. */
  async status(): Promise<EgressStatus> {
    const record = await this.store.get(this.projectId)
    return {
      projectId: this.projectId,
      consented: record?.consented === true,
      decidedAt: record?.decidedAt,
      allowedHosts: [...this.allowedHosts],
    }
  }

  /** Add one exact public host only after an explicit per-host user confirmation. */
  addAllowedHost(host: string, userConfirmed: boolean): void {
    if (userConfirmed !== true || typeof host !== 'string' || host !== host.toLowerCase() ||
        host.length > 253 || host.includes('*') || host.includes('/') || host.includes('\\') ||
        isIP(host) !== 0 || host === 'localhost' || host.endsWith('.localhost') ||
        host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.test') ||
        host.endsWith('.invalid') || host.endsWith('.example') || !host.includes('.')) {
      throw new EgressError('endpoint', 'egress: adding a host requires explicit confirmation and an exact public DNS hostname')
    }
    let parsed: URL
    try { parsed = new URL(`https://${host}`) } catch { throw new EgressError('endpoint', 'egress: host is not a valid DNS hostname') }
    if (parsed.hostname !== host || parsed.username || parsed.password || parsed.port || parsed.pathname !== '/') {
      throw new EgressError('endpoint', 'egress: host must be an exact DNS hostname without URL components')
    }
    this.allowedHosts.add(host)
  }

  /** Remove an exact host from the project allowlist. */
  removeAllowedHost(host: string): boolean {
    return this.allowedHosts.delete(host.toLowerCase())
  }

  isAllowedHost(host: string): boolean {
    return this.allowedHosts.has(host)
  }

  /** Throws `EgressError('endpoint', ...)` if `host` is not on the allowlist. */
  assertAllowedHost(host: string): void {
    if (!this.isAllowedHost(host)) {
      const known = [...this.allowedHosts].join(', ') || 'none'
      throw new EgressError('endpoint', `egress: host "${host}" is not in the allowlist for project "${this.projectId}". Allowed: ${known}.`)
    }
  }
}

export const name = 'bundle-egress'
export function apply(ctx: Context, config: EgressConfig) {
  ctx.plugin(EgressPolicy, config)
}
