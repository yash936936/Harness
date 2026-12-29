import { lstat, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { appendTextFileNoFollow, assertNoSymlinkParents, readTextRangeNoFollow } from '../util/secure-file.js'
import { withFileLock } from '../util/filelock.js'

export type ProviderSetupAuditAction =
  | 'test'
  | 'save'
  | 'project-consent-grant'
  | 'project-consent-revoke'
  | 'binding-consent-revoke'
  | 'binding-consent-grant'
  | 'host-consent-grant'
  | 'host-consent-revoke'
  | 'delete'

export type ProviderSetupAuditPhase = 'started' | 'succeeded' | 'failed'
export type ProviderSetupAuditReason = 'invalid-input' | 'provider-error' | 'consent-error' | 'storage-error' | 'cancelled' | 'unknown'

export interface ProviderSetupAuditEvent {
  readonly action: ProviderSetupAuditAction
  readonly phase: ProviderSetupAuditPhase
  readonly provider?: 'openai' | 'openrouter'
  readonly host?: string
  readonly reason?: ProviderSetupAuditReason
}

export interface ProviderSetupAudit {
  append(event: ProviderSetupAuditEvent): Promise<void>
}

const MAX_AUDIT_BYTES = 8 * 1024 * 1024
const MAX_EVENT_BYTES = 2048

function validateEvent(event: ProviderSetupAuditEvent): void {
  if (!event || typeof event !== 'object' || Array.isArray(event) || Object.keys(event).some((key) => !['action', 'phase', 'provider', 'host', 'reason'].includes(key)) ||
      !['test', 'save', 'project-consent-grant', 'project-consent-revoke', 'binding-consent-grant', 'binding-consent-revoke', 'host-consent-grant', 'host-consent-revoke', 'delete'].includes(event.action) ||
      !['started', 'succeeded', 'failed'].includes(event.phase)) throw new TypeError('provider setup audit: invalid event')
  if (event.provider !== undefined && event.provider !== 'openai' && event.provider !== 'openrouter') throw new TypeError('provider setup audit: invalid provider')
  if (event.host !== undefined && event.host !== 'api.openai.com' && event.host !== 'openrouter.ai') throw new TypeError('provider setup audit: invalid host')
  if (event.reason !== undefined && !['invalid-input', 'provider-error', 'consent-error', 'storage-error', 'cancelled', 'unknown'].includes(event.reason)) throw new TypeError('provider setup audit: invalid reason')
  if (event.phase !== 'failed' && event.reason !== undefined) throw new TypeError('provider setup audit: reason is only valid for failed events')
}

/** Append-only, project-local provider setup history. Secret material and free-form errors are never accepted. */
export class FileProviderSetupAudit implements ProviderSetupAudit {
  constructor(private readonly path: string) {}

  async append(event: ProviderSetupAuditEvent): Promise<void> {
    validateEvent(event)
    const record = { version: 1, ts: new Date().toISOString(), ...event }
    const line = JSON.stringify(record) + String.fromCharCode(10)
    if (Buffer.byteLength(line, 'utf8') > MAX_EVENT_BYTES) throw new Error('provider setup audit: event exceeds the size limit')

    await mkdir(dirname(this.path), { recursive: true })
    await assertNoSymlinkParents(this.path)
    await withFileLock(`${this.path}.lock`, async () => {
      await assertNoSymlinkParents(this.path)
      try {
        const current = await lstat(this.path)
        if (!current.isFile() || current.isSymbolicLink() || current.nlink !== 1 || (process.platform !== 'win32' && (current.mode & 0o077) !== 0)) throw new Error('provider setup audit: target must be a private regular non-symlink file with one link')
        if (current.size + Buffer.byteLength(line, 'utf8') > MAX_AUDIT_BYTES) throw new Error('provider setup audit: append-only log reached its 8 MiB limit')
        if (current.size > 0) {
          const previousByte = await readTextRangeNoFollow(this.path, current.size - 1, 1)
          if (previousByte.charCodeAt(0) !== 10) throw new Error('provider setup audit: incomplete final record; refusing to append')
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      await appendTextFileNoFollow(this.path, line)
    })
  }
}
