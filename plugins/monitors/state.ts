import type { Status, Maintenance, MonitorSettings } from '@pulse/types'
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
// A lease and its maintenance cutoff must cover the same retries and per-attempt overhead.
export function checkBudgetMs({ retries, timeoutMs }: MonitorSettings) {
  return (retries + 1) * (timeoutMs + 2500)
}
export function nextDue(windows: Maintenance[], now: number, due: number) {
  for (const w of windows) if (w.startsAt > now) due = Math.min(due, w.startsAt)
  return due
}
