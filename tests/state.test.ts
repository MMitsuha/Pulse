import { expect, it, describe } from 'vitest'
import { nextState, maintenanceAt } from '../plugins/monitors/state'
describe('monitor state', () => {
  it('separates samples from consecutive-failure decisions', () => {
    expect(nextState('UP', 0, { ok: false, message: 'x' }, 2, 0)).toEqual({ status: 'UP', failures: 1 })
    expect(nextState('PENDING', 1, { ok: false, message: 'x' }, 2, 0)).toEqual({
      status: 'DOWN',
      failures: 2,
    })
    expect(nextState('DOWN', 2, { ok: true, message: 'ok', latencyMs: 100 }, 2, 100)).toEqual({
      status: 'UP',
      failures: 0,
    })
    expect(nextState('UP', 0, { ok: true, message: 'ok', latencyMs: 101 }, 2, 100).status).toBe(
      'DEGRADED',
    )
    expect(nextState('MAINTENANCE', 0, { ok: false, message: 'x' }, 2, 0).status).toBe('PENDING')
  })
  it('uses half-open windows and merges overlapping schedules', () => {
    const windows = [
      { title: 'A', startsAt: 10, endsAt: 30 },
      { title: 'B', startsAt: 20, endsAt: 40 },
    ]
    expect(maintenanceAt(windows, 9)).toBe(null)
    expect(maintenanceAt(windows, 10)).toBe(40)
    expect(maintenanceAt(windows, 30)).toBe(40)
    expect(maintenanceAt(windows, 40)).toBe(null)
  })
})
