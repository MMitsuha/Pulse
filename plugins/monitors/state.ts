import type { Status, Maintenance } from '@pulse/types'
import type { CheckResult } from '@pulse/sdk'

export function nextState(
  previous: Status,
  streak: number,
  result: CheckResult,
  threshold: number,
  latencyLimit: number,
): { status: Status; failures: number } {
  if (!result.ok) {
    const failures = streak + 1
    const before = previous === 'MAINTENANCE' || previous === 'PAUSED' ? 'PENDING' : previous
    return { status: failures >= threshold ? 'DOWN' : before, failures }
  }
  const slow = latencyLimit > 0 && (result.latencyMs ?? 0) > latencyLimit
  return { status: result.degraded || slow ? 'DEGRADED' : 'UP', failures: 0 }
}
export { maintenanceAt } from '@pulse/types'
export function nextDue(windows: Maintenance[], now: number, due: number) {
  return Math.min(due, ...windows.filter((w) => w.startsAt > now).map((w) => w.startsAt))
}
