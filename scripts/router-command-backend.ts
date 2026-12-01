/**
 * Fail-closed compatibility stub for the retired host-executable router adapter.
 *
 * D-117 permits development command execution only inside an explicitly selected
 * remote cloud sandbox. This evaluation adapter launched arbitrary host commands
 * and is intentionally unavailable. Do not restore a subprocess implementation here.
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
