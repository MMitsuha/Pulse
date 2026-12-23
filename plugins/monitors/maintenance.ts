import { Problem, type Journal, type Query } from '@pulse/sdk'
import { type Maintenance, type Status, maintenanceLimit } from '@pulse/types'
import { replaceWindows, settings, type MonitorRow } from './records'
import { maintenanceAt, nextDue } from './state'

/** The caller owns the monitor row lock for the entire edit. Never round-trip
 * provider fields, credentials or routing settings for a calendar operation. */
export async function changeMaintenance(
  q: Query,
  journal: Journal,
  row: MonitorRow,
  windows: Maintenance[],
  now: number,
  entry: Maintenance | null,
) {
  const active = maintenanceAt(windows, now)
  let updated: Maintenance[]
  if (entry) {
    if (entry.endsAt <= now) throw new Problem(400, 'window_expired')
    if (
      windows.some(
        (w) => w.startsAt === entry.startsAt && w.endsAt === entry.endsAt && w.title === entry.title,
      )
    )
      return false
    if (windows.length >= maintenanceLimit) throw new Problem(409, 'maintenance_limit')
    updated = [...windows, entry]
  } else {
    if (!active) return false
    // End only intervals that have started. An interval starting at exactly
    // this instant has no elapsed portion to preserve.
    updated = windows
      .filter((w) => w.startsAt !== now)
      .map((w) => (w.startsAt < now && w.endsAt > now ? { ...w, endsAt: now } : w))
  }
  await replaceWindows(q, row.id, updated)
  if (row.paused) return 'preserve'
  // Only interrupt probes whose lease can overlap the new window. The
  // completion transaction will read the new calendar for the next deadline.
  if (entry && row.lease_id && row.lease_until && entry.startsAt > Math.max(row.lease_until, now))
    return 'preserve'

  const until = maintenanceAt(updated, now)
  const leaving = !until && (!!active || row.status === 'MAINTENANCE')
  const status: Status = until ? 'MAINTENANCE' : leaving ? 'PENDING' : row.status
  const due = until ?? (leaving ? now : nextDue(updated, now, row.due_at))
  const changed = status !== row.status
  await q.run(
    `UPDATE monitors SET due_at=?,status=?,changed_at=?,failures=?,message=?,
      lease_id=NULL,lease_until=NULL,revision=revision+1 WHERE id=?`,
    [
      due,
      status,
      changed ? now : row.changed_at,
      until || leaving ? 0 : row.failures,
      changed ? null : row.message,
      row.id,
    ],
  )
  if (changed)
    await journal.append(q, {
      monitorId: row.id,
      previous: row.status,
      status,
      at: now,
      failures: 0,
      severity: settings(row).severity,
      message: until ? 'Maintenance window' : 'Maintenance ended',
    })
  return 'reschedule'
}
