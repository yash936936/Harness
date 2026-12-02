/**
 * Retired host-executable router adapter.
 *
 * D-117 permits development command execution only inside an explicitly
 * selected remote cloud sandbox. This adapter launched arbitrary host
 * executables and is intentionally fail-closed. Router evaluation supports
 * only in-process backends until a separately authorized remote adapter exists.
 */
export interface CommandBackendConfig {
  readonly command?: string
}

export class CommandBackend {
  readonly name = 'needle' as const

  constructor(_config: CommandBackendConfig) {
    throw new Error('router backend: host command execution is disabled under D-117')
  }
}
