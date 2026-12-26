import type { Query } from '@pulse/sdk'
import type { Status } from '@pulse/types'
import { settings, type MonitorRow } from './records'

export function recheckFlappingAlerts(q: Query, id: string, at: number) {
  return q.run(
    'UPDATE alert_work SET due_at=? WHERE incident_id IN (SELECT id FROM incidents WHERE monitor_id=?) AND due_at>?',
    [at, id, at],
  )
}

export function observe(row: MonitorRow, status: Status, at: number, ok: boolean) {
  const { flap } = settings(row)
  const first = ok ? null : row.failures ? (row.first_failure_at ?? at) : at
  const tracked = (s: Status) => ['UP', 'DOWN', 'DEGRADED'].includes(s)
  let since = row.flapping_since
  let times: number[] = JSON.parse(row.flips)
  if (!flap || !tracked(status)) return { first, since: null, flips: '[]' }
  if (since != null && at - row.changed_at >= flap.stableSec * 1000 && status === row.status) {
    times = []
    since = null
  }
  times = times.filter((t) => t > at - flap.windowSec * 1000)
  if (tracked(row.status) && row.status !== status) {
    times.push(at)
    if (times.length >= flap.changes) since ??= at
  }
  return { first, since, flips: JSON.stringify(times.slice(-100)) }
}
