export type ExternalMemoryKind = 'episode' | 'fact' | 'procedure'

export interface ExternalMemoryHit {
  readonly id: string
  readonly text: string
  readonly kind?: ExternalMemoryKind
  readonly source?: string
  readonly score?: number
}

export interface ExternalMemorySearchResult {
  readonly items: readonly ExternalMemoryHit[]
  readonly abstained: boolean
}

export interface ExternalMemoryWriteInput {
  readonly kind: ExternalMemoryKind
  readonly text: string
  readonly entity?: string
  readonly attribute?: string
  readonly value?: string
  readonly idempotencyKey: string
}

export interface ExternalMemoryWriteResult {
  readonly status: 'added' | 'superseded' | 'noop' | 'contested' | 'quarantined'
  readonly id?: string
}

export interface ExternalMemoryAdapter {
  health(signal?: AbortSignal): Promise<{ ok: boolean; detail?: string }>
  search(input: { query: string; k: number }, signal?: AbortSignal): Promise<ExternalMemorySearchResult>
  write(input: ExternalMemoryWriteInput, signal?: AbortSignal): Promise<ExternalMemoryWriteResult>
  close?(): Promise<void>
}

export interface ExternalMemoryRuntimeConfig {
  readonly enabled?: boolean
  readonly consented?: boolean
  readonly autoWriteSummaries?: boolean
  readonly adapter?: ExternalMemoryAdapter
}

export class ExternalMemoryError extends Error {
  override name = 'ExternalMemoryError'
}
