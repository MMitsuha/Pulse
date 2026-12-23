import type { Query } from '@pulse/sdk'
import type { MonitorSettings } from '@pulse/types'

/** Hold automatic fault notifications only. A scheduled window can already be
 * active before the scheduler has changed a stored DOWN status to MAINTENANCE. */
export async function dependencyDeadline(q: Query, { dependsOn }: MonitorSettings, now: number) {
  if (!dependsOn?.length) return 0
  const ids = dependsOn.map(() => '?').join(',')
  const down = await q.one(
    `SELECT 1 FROM monitors m WHERE m.id IN (${ids}) AND m.status='DOWN'
      AND NOT EXISTS (SELECT 1 FROM maintenance_windows w
        WHERE w.monitor_id=m.id AND w.starts_at<=? AND w.ends_at>?) LIMIT 1`,
    [...dependsOn, now, now],
  )
  // Persist the next check in alert_work or deliveries, even across a restart.
  return down ? now + 5000 : 0
}
