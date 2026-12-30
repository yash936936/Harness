import { describe, expect, it } from 'vitest'
import { ModelPoolStateMachine } from '../src/bundles/model-pool/state.js'

function fakeClock(start = Date.parse('2026-12-29T10:00:00.000Z')) {
  let current = start
  return { clock: { now: () => current }, advance: (ms: number) => { current += ms }, now: () => current }
}

describe('model pool provider state machine', () => {
  it('registers ready and disabled entries and rejects duplicate IDs', () => {
    const machine = new ModelPoolStateMachine()
    expect(machine.register('small', true).state).toBe('ready')
    expect(machine.register('large', false).state).toBe('disabled')
    expect(() => machine.register('small', true)).toThrow(/already registered/)
  })

  it('applies injected-clock exponential backoff and returns to ready at retry time', () => {
    const time = fakeClock()
    const machine = new ModelPoolStateMachine({ clock: time.clock })
    machine.register('small')
    const first = machine.recordFailure('small', { kind: 'rate_limit' })
    expect(first.disposition).toBe('retry-entry')
    expect(first.health).toMatchObject({ state: 'cooling', consecutiveFailures: 1, retryAt: new Date(time.now() + 5_000).toISOString() })
    time.advance(5_000)
    expect(machine.get('small').state).toBe('ready')
    const second = machine.recordFailure('small', { kind: 'server' })
    expect(second.health.retryAt).toBe(new Date(time.now() + 10_000).toISOString())
    time.advance(10_000)
    machine.get('small')
    const third = machine.recordFailure('small', { kind: 'timeout' })
    expect(third.health.retryAt).toBe(new Date(time.now() + 20_000).toISOString())
  })

  it('honors bounded provider retry-after values', () => {
    const time = fakeClock()
    const machine = new ModelPoolStateMachine({ clock: time.clock, maxRetryAfterMs: 30_000 })
    machine.register('small')
    const result = machine.recordFailure('small', { kind: 'rate_limit', retryAfterMs: 90_000 })
    expect(result.health.retryAt).toBe(new Date(time.now() + 30_000).toISOString())
  })

  it('exhausts quota until provider reset or next UTC midnight', () => {
    const start = Date.parse('2026-12-29T23:59:00.000Z')
    const time = fakeClock(start)
    const machine = new ModelPoolStateMachine({ clock: time.clock })
    machine.register('small')
    const fallback = machine.recordFailure('small', { kind: 'quota' })
    expect(fallback.health).toMatchObject({ state: 'exhausted', retryAt: '2026-12-30T00:00:00.000Z' })
    machine.reset('small')
    const providerReset = machine.recordFailure('small', { kind: 'quota', quotaResetAt: '2026-12-30T03:00:00.000Z' })
    expect(providerReset.health.retryAt).toBe('2026-12-30T03:00:00.000Z')
    time.advance(4 * 60 * 60_000)
    expect(machine.get('small').state).toBe('ready')
  })

  it('blocks authentication and payment failures until manual reset', () => {
    const machine = new ModelPoolStateMachine()
    machine.register('small')
    expect(machine.recordFailure('small', { kind: 'auth' }).health.state).toBe('blocked')
    expect(machine.get('small').state).toBe('blocked')
    expect(machine.reset('small').state).toBe('ready')
    expect(machine.recordFailure('small', { kind: 'payment' }).health.state).toBe('blocked')
  })

  it('does not fail over on budget, invalid request or config failures and skips consent failures', () => {
    const machine = new ModelPoolStateMachine()
    machine.register('small')
    for (const kind of ['budget', 'invalid_request', 'config', 'cancelled', 'unknown'] as const) {
      const result = machine.recordFailure('small', { kind })
      expect(result.disposition).toBe('stop-request')
      expect(result.health.state).toBe('ready')
      expect(result.health.consecutiveFailures).toBe(0)
    }
    expect(machine.recordFailure('small', { kind: 'consent' }).disposition).toBe('skip-entry')
    expect(machine.get('small').state).toBe('ready')
  })

  it('resets failure streak and tracks latency after success', () => {
    const time = fakeClock()
    const machine = new ModelPoolStateMachine({ clock: time.clock })
    machine.register('small')
    machine.recordFailure('small', { kind: 'network' })
    const success = machine.recordSuccess('small', 100)
    expect(success).toMatchObject({ state: 'ready', consecutiveFailures: 0, averageLatencyMs: 100 })
    time.advance(1_000)
    const next = machine.recordSuccess('small', 200)
    expect(next.averageLatencyMs).toBe(120)
    expect(next.lastSuccessAt).toBe(new Date(time.now()).toISOString())
  })

  it('waits only when the earliest retry is inside the configured wait window', () => {
    const time = fakeClock()
    const machine = new ModelPoolStateMachine({ clock: time.clock })
    machine.register('small')
    machine.register('medium')
    machine.recordFailure('small', { kind: 'rate_limit', retryAfterMs: 20_000 })
    machine.recordFailure('medium', { kind: 'server', retryAfterMs: 10_000 })
    expect(machine.nextAvailableAt(['small', 'medium'])).toBe(time.now() + 10_000)
    expect(machine.canWait(['small', 'medium'], 15_000)).toBe(time.now() + 10_000)
    expect(machine.canWait(['small', 'medium'], 5_000)).toBeUndefined()
    machine.reset('small')
    expect(machine.nextAvailableAt(['small', 'medium'])).toBe(time.now())
    expect(machine.canWait(['small', 'medium'], 60_000)).toBeUndefined()
  })

  it('requires explicit reset to unblock an entry and rejects unknown IDs', () => {
    const machine = new ModelPoolStateMachine()
    machine.register('small')
    machine.recordFailure('small', { kind: 'auth' })
    expect(machine.setEnabled('small', true).state).toBe('blocked')
    expect(machine.reset('small').state).toBe('ready')
    expect(() => machine.get('missing')).toThrow(/unknown entry/)
  })
})
