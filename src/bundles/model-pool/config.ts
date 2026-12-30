/** Strict model-pool configuration validation with consent and local-inference safeguards. */
import { isIP } from 'node:net'
import { isAbsolute } from 'node:path'
import {
  MODEL_POOL_CAPABILITIES, MODEL_POOL_DATA_CLASSES, MODEL_POOL_ROLES, MODEL_POOL_TIERS,
  type ModelPoolCapability, type ModelPoolConfig, type ModelPoolDataClass, type ModelPoolEntryConfig, type ModelPoolRole, type ModelPoolTier,
} from './types.js'

export class ModelPoolConfigError extends Error {
  override name = 'ModelPoolConfigError'
}

export const DEFAULT_MODEL_POOL_CONFIG: ModelPoolConfig = Object.freeze({
  enabled: false,
  policyVersion: 1,
  defaultTier: 'medium',
  minimumTier: 'small',
  maximumTier: 'large',
  maxEscalations: 1,
  maxFailovers: 1,
  maxWaitMs: 60_000,
  failover: Object.freeze({ enabled: false }),
  escalation: Object.freeze({ enabled: false }),
  entries: Object.freeze([]),
})

function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ModelPoolConfigError(`modelPool: ${name} must be an object`)
  return value as Record<string, unknown>
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[], name: string): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key))
  if (unknown.length) throw new ModelPoolConfigError(`modelPool: unsupported ${name} field(s): ${unknown.join(', ')}`)
}

function text(value: unknown, name: string, max: number, pattern?: RegExp): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f\u007f]/.test(value) || (pattern && !pattern.test(value))) {
    throw new ModelPoolConfigError(`modelPool: ${name} is invalid`)
  }
  return value.trim()
}

function bool(value: unknown, name: string, fallback: boolean): boolean {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') throw new ModelPoolConfigError(`modelPool: ${name} must be boolean`)
  return value
}

function integer(value: unknown, name: string, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) {
    throw new ModelPoolConfigError(`modelPool: ${name} must be an integer from ${min} to ${max}`)
  }
  return value as number
}

function nonNegativeDecimal(value: unknown, name: string, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) {
    throw new ModelPoolConfigError(`modelPool: ${name} must be a finite number from 0 to ${max}`)
  }
  return value
}

function decimal(value: unknown, name: string, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > max) {
    throw new ModelPoolConfigError(`modelPool: ${name} must be a positive finite number no greater than ${max}`)
  }
  return value
}

function choice<T extends string>(value: unknown, values: readonly T[], name: string, fallback: T): T {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !values.includes(value as T)) throw new ModelPoolConfigError(`modelPool: unsupported ${name}`)
  return value as T
}

function stringList<T extends string>(value: unknown, allowed: readonly T[], name: string): readonly T[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > allowed.length ||
      value.some((item) => typeof item !== 'string' || !allowed.includes(item as T)) ||
      new Set(value).size !== value.length) {
    throw new ModelPoolConfigError(`modelPool: ${name} must contain unique supported values`)
  }
  return Object.freeze([...value]) as readonly T[]
}

function isPrivateOrLoopbackHost(host: string): boolean {
  const value = host.toLowerCase().replace(/^\[|\]$/g, '')
  if (value === 'localhost' || value.endsWith('.localhost') || value.endsWith('.local') || value === '::1' || value === '0.0.0.0') return true
  const family = isIP(value)
  if (family === 4) {
    const parts = value.split('.').map(Number)
    return parts[0] === 10 || parts[0] === 127 || parts[0] === 0 || parts[0] === 169 && parts[1] === 254 ||
      parts[0] === 192 && parts[1] === 168 || parts[0] === 172 && parts[1]! >= 16 && parts[1]! <= 31
  }
  if (family === 6) return value === '::1' || value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80:')
  return false
}

function host(value: unknown): string {
  const result = text(value, 'hostAllowlist entry', 253).toLowerCase()
  if (result.includes('*') || result.includes('/') || result.includes('@') || isPrivateOrLoopbackHost(result)) {
    throw new ModelPoolConfigError('modelPool: hostAllowlist entries must be explicit public hosts')
  }
  if (isIP(result) === 0 && !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(result)) {
    throw new ModelPoolConfigError('modelPool: hostAllowlist entry is not a valid hostname')
  }
  return result
}

function entry(value: unknown, index: number): ModelPoolEntryConfig {
  const item = record(value, `entries[${index}]`)
  exactKeys(item, [
    'id', 'label', 'provider', 'model', 'tier', 'roles', 'capabilities', 'dataClasses', 'priority', 'enabled',
    'baseUrl', 'keyRef', 'hostAllowlist', 'bindingConsent', 'perMinute', 'perDay', 'maxConcurrent',
    'maxPending', 'maxContextTokens', 'maxOutputTokens', 'maxTokensPerTask', 'maxTokensPerDay', 'maxCostUsdPerTask', 'maxCostUsdPerDay', 'inputCostUsdPerMillionTokens', 'outputCostUsdPerMillionTokens',
  ], `entries[${index}]`)
  const id = text(item.id, `entries[${index}].id`, 64, /^[a-z0-9][a-z0-9._-]*$/)
  const provider = text(item.provider, `entries[${index}].provider`, 64, /^[a-z][a-z0-9._-]*$/)
  if (['ollama', 'llamacpp', 'llama.cpp', 'localai', 'vllm', 'lmstudio', 'jan'].includes(provider.toLowerCase())) throw new ModelPoolConfigError('modelPool: local inference is outside D-121 and cannot be registered')
  const hostAllowlist = Object.freeze((Array.isArray(item.hostAllowlist) ? item.hostAllowlist : []).map(host))
  if (!hostAllowlist.length || new Set(hostAllowlist).size !== hostAllowlist.length) {
    throw new ModelPoolConfigError(`modelPool: entries[${index}].hostAllowlist must contain unique public hosts`)
  }
  let baseUrl: string | undefined
  if (item.baseUrl !== undefined) {
    const raw = text(item.baseUrl, `entries[${index}].baseUrl`, 2_048)
    let parsed: URL
    try { parsed = new URL(raw) } catch { throw new ModelPoolConfigError(`modelPool: entries[${index}].baseUrl is invalid`) }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash ||
        isPrivateOrLoopbackHost(parsed.hostname) || !hostAllowlist.includes(parsed.hostname.toLowerCase())) {
      throw new ModelPoolConfigError(`modelPool: entries[${index}].baseUrl must use an allowlisted public HTTPS host`)
    }
    baseUrl = parsed.toString().replace(/\/$/, '')
  }
  if (item.bindingConsent !== undefined && item.bindingConsent !== false) {
    throw new ModelPoolConfigError('modelPool: provider binding consent can only be granted through the authenticated setup flow')
  }
  const keyRef = item.keyRef === undefined ? undefined : text(item.keyRef, `entries[${index}].keyRef`, 128, /^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/)
  if (item.perMinute !== undefined && item.perDay !== undefined && Number(item.perMinute) > Number(item.perDay)) {
    throw new ModelPoolConfigError(`modelPool: entries[${index}].perMinute cannot exceed perDay`)
  }
  if (item.maxTokensPerTask !== undefined && item.maxTokensPerDay !== undefined && Number(item.maxTokensPerTask) > Number(item.maxTokensPerDay)) {
    throw new ModelPoolConfigError(`modelPool: entries[${index}].maxTokensPerTask cannot exceed maxTokensPerDay`)
  }
  if (item.maxCostUsdPerTask !== undefined && item.maxCostUsdPerDay !== undefined && Number(item.maxCostUsdPerTask) > Number(item.maxCostUsdPerDay)) {
    throw new ModelPoolConfigError(`modelPool: entries[${index}].maxCostUsdPerTask cannot exceed maxCostUsdPerDay`)
  }
  if ((item.maxCostUsdPerTask !== undefined || item.maxCostUsdPerDay !== undefined) &&
      (item.inputCostUsdPerMillionTokens === undefined || item.outputCostUsdPerMillionTokens === undefined)) {
    throw new ModelPoolConfigError(`modelPool: entries[${index}] cost budgets require input and output token prices`)
  }
  if (item.maxOutputTokens !== undefined && item.maxContextTokens !== undefined && Number(item.maxOutputTokens) > Number(item.maxContextTokens)) {
    throw new ModelPoolConfigError(`modelPool: entries[${index}].maxOutputTokens cannot exceed maxContextTokens`)
  }
  if (keyRef && /^(?:sk-|bearer\s)/i.test(keyRef)) throw new ModelPoolConfigError('modelPool: keyRef must be a credential-store reference, not a credential')
  return Object.freeze({
    id,
    label: text(item.label, `entries[${index}].label`, 100),
    provider,
    model: text(item.model, `entries[${index}].model`, 200),
    tier: choice(item.tier, MODEL_POOL_TIERS, `entries[${index}].tier`, 'medium'),
    roles: stringList(item.roles, MODEL_POOL_ROLES, `entries[${index}].roles`) as readonly ModelPoolRole[],
    capabilities: stringList(item.capabilities, MODEL_POOL_CAPABILITIES, `entries[${index}].capabilities`) as readonly ModelPoolCapability[],
    dataClasses: item.dataClasses === undefined ? Object.freeze(['public'] as const) : stringList(item.dataClasses, MODEL_POOL_DATA_CLASSES, `entries[${index}].dataClasses`) as readonly ModelPoolDataClass[],
    priority: integer(item.priority, `entries[${index}].priority`, 100, 0, 10_000),
    enabled: bool(item.enabled, `entries[${index}].enabled`, false),
    ...(baseUrl ? { baseUrl } : {}),
    ...(keyRef ? { keyRef } : {}),
    hostAllowlist,
    bindingConsent: false,
    ...(item.perMinute !== undefined ? { perMinute: integer(item.perMinute, `entries[${index}].perMinute`, 1, 1, 1_000_000) } : {}),
    ...(item.perDay !== undefined ? { perDay: integer(item.perDay, `entries[${index}].perDay`, 1, 1, 100_000_000) } : {}),
    ...(item.maxConcurrent !== undefined ? { maxConcurrent: integer(item.maxConcurrent, `entries[${index}].maxConcurrent`, 1, 1, 1_000) } : {}),
    ...(item.maxPending !== undefined ? { maxPending: integer(item.maxPending, `entries[${index}].maxPending`, 0, 0, 10_000) } : {}),
    ...(item.maxContextTokens !== undefined ? { maxContextTokens: integer(item.maxContextTokens, `entries[${index}].maxContextTokens`, 1, 256, 2_000_000) } : {}),
    ...(item.maxOutputTokens !== undefined ? { maxOutputTokens: integer(item.maxOutputTokens, `entries[${index}].maxOutputTokens`, 1, 1, 131_072) } : {}),
    ...(item.maxTokensPerTask !== undefined ? { maxTokensPerTask: integer(item.maxTokensPerTask, `entries[${index}].maxTokensPerTask`, 1, 1, 100_000_000) } : {}),
    ...(item.maxTokensPerDay !== undefined ? { maxTokensPerDay: integer(item.maxTokensPerDay, `entries[${index}].maxTokensPerDay`, 1, 1, 1_000_000_000) } : {}),
    ...(item.maxCostUsdPerTask !== undefined ? { maxCostUsdPerTask: decimal(item.maxCostUsdPerTask, `entries[${index}].maxCostUsdPerTask`, 100_000) } : {}),
    ...(item.maxCostUsdPerDay !== undefined ? { maxCostUsdPerDay: decimal(item.maxCostUsdPerDay, `entries[${index}].maxCostUsdPerDay`, 1_000_000) } : {}),
    ...(item.inputCostUsdPerMillionTokens !== undefined ? { inputCostUsdPerMillionTokens: nonNegativeDecimal(item.inputCostUsdPerMillionTokens, `entries[${index}].inputCostUsdPerMillionTokens`, 1_000_000) } : {}),
    ...(item.outputCostUsdPerMillionTokens !== undefined ? { outputCostUsdPerMillionTokens: nonNegativeDecimal(item.outputCostUsdPerMillionTokens, `entries[${index}].outputCostUsdPerMillionTokens`, 1_000_000) } : {}),
  })
}

export function validateModelPoolConfig(value: unknown = {}): ModelPoolConfig {
  const config = record(value, 'configuration')
  exactKeys(config, [
    'enabled', 'policyVersion', 'defaultTier', 'minimumTier', 'maximumTier', 'maxEscalations', 'maxFailovers', 'maxWaitMs', 'failover', 'escalation', 'persistence', 'entries',
  ], 'configuration')
  const failover = config.failover === undefined ? {} : record(config.failover, 'failover')
  const escalation = config.escalation === undefined ? {} : record(config.escalation, 'escalation')
  exactKeys(failover, ['enabled'], 'failover')
  exactKeys(escalation, ['enabled'], 'escalation')
  let persistence: ModelPoolConfig['persistence']
  if (config.persistence !== undefined) {
    const value = record(config.persistence, 'persistence')
    exactKeys(value, ['databasePath', 'projectId', 'reservationTtlMs'], 'persistence')
    const databasePath = text(value.databasePath, 'persistence.databasePath', 4_096)
    if (!isAbsolute(databasePath)) throw new ModelPoolConfigError('modelPool: persistence.databasePath must be absolute')
    const projectId = text(value.projectId, 'persistence.projectId', 256)
    const reservationTtlMs = integer(value.reservationTtlMs, 'persistence.reservationTtlMs', 30 * 60_000, 1_000, 24 * 60 * 60_000)
    persistence = Object.freeze({ databasePath, projectId, reservationTtlMs })
  }
  const entries = config.entries === undefined ? [] : config.entries
  if (!Array.isArray(entries) || entries.length > 32) throw new ModelPoolConfigError('modelPool: entries must be an array with at most 32 entries')
  const normalizedEntries = entries.map(entry)
  if (new Set(normalizedEntries.map((item) => item.id)).size !== normalizedEntries.length) {
    throw new ModelPoolConfigError('modelPool: entry ids must be unique')
  }
  const enabled = bool(config.enabled, 'enabled', false)
  const failoverEnabled = bool(failover.enabled, 'failover.enabled', false)
  const escalationEnabled = bool(escalation.enabled, 'escalation.enabled', false)
  const enabledEntries = normalizedEntries.filter((item) => item.enabled)
  if (enabled && !enabledEntries.length) throw new ModelPoolConfigError('modelPool: enabled routing requires at least one enabled entry')
  if (failoverEnabled && enabledEntries.length < 2) throw new ModelPoolConfigError('modelPool: failover requires at least two enabled entries')
  if (escalationEnabled && new Set(enabledEntries.map((item) => item.tier)).size < 2) {
    throw new ModelPoolConfigError('modelPool: escalation requires enabled entries in at least two tiers')
  }
  const defaultTier = choice(config.defaultTier, MODEL_POOL_TIERS, 'defaultTier', 'medium')
  const minimumTier = choice(config.minimumTier, MODEL_POOL_TIERS, 'minimumTier', 'small')
  const maximumTier = choice(config.maximumTier, MODEL_POOL_TIERS, 'maximumTier', 'large')
  const tierRank = (tier: ModelPoolTier): number => MODEL_POOL_TIERS.indexOf(tier)
  if (tierRank(minimumTier) > tierRank(maximumTier)) throw new ModelPoolConfigError('modelPool: minimumTier cannot exceed maximumTier')
  if (tierRank(defaultTier) < tierRank(minimumTier) || tierRank(defaultTier) > tierRank(maximumTier)) {
    throw new ModelPoolConfigError('modelPool: defaultTier must be within the configured tier bounds')
  }
  const maxFailovers = integer(config.maxFailovers, 'maxFailovers', 1, 0, 8)
  const maxEscalations = integer(config.maxEscalations, 'maxEscalations', 1, 0, 2)
  if (failoverEnabled && maxFailovers < 1) throw new ModelPoolConfigError('modelPool: enabled failover requires at least one failover attempt')
  if (escalationEnabled && maxEscalations < 1) throw new ModelPoolConfigError('modelPool: enabled escalation requires at least one escalation')
  if (failoverEnabled && maxFailovers > enabledEntries.length - 1) {
    throw new ModelPoolConfigError('modelPool: maxFailovers cannot exceed the number of alternate enabled entries')
  }
  return Object.freeze({
    enabled,
    policyVersion: integer(config.policyVersion, 'policyVersion', 1, 1, 1_000_000),
    defaultTier,
    minimumTier,
    maximumTier,
    maxEscalations,
    maxFailovers,
    maxWaitMs: integer(config.maxWaitMs, 'maxWaitMs', 60_000, 0, 60_000),
    failover: Object.freeze({ enabled: failoverEnabled }),
    escalation: Object.freeze({ enabled: escalationEnabled }),
    ...(persistence ? { persistence } : {}),
    entries: Object.freeze(normalizedEntries),
  })
}
