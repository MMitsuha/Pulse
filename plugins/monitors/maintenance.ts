import { Problem, type Journal, type Query } from '@pulse/sdk'
import { type Maintenance, type Status, maintenanceLimit } from '@pulse/types'
import { replaceWindows, settings, type MonitorRow } from './records'
import { maintenanceAt, nextDue } from './state'

async function suspend(q: Query, journal: Journal, row: MonitorRow, until: number, now: number) {
  const changedAt = row.status === 'MAINTENANCE' ? row.changed_at : now
  const changed = await q.run(
    `UPDATE monitors SET status='MAINTENANCE',first_failure_at=NULL,flips='[]',flapping_since=NULL,failures=0,message=NULL,changed_at=?,due_at=?,
      lease_until=NULL,lease_id=NULL WHERE id=? AND revision=? AND paused=0`,
    [changedAt, until, row.id, row.revision],
  )
  if (!changed) return
  if (row.status !== 'MAINTENANCE')
    await journal.append(q, {
      monitorId: row.id,
      at: now,
      status: 'MAINTENANCE',
      previous: row.status,
      message: 'Maintenance window',
      failures: 0,
      severity: settings(row).severity,
    })
  row.changed_at = changedAt
  row.status = 'MAINTENANCE'
  row.due_at = until
  row.failures = 0
  row.message = null
}

export async function pending(
  q: Query,
  journal: Journal,
  row: MonitorRow,
  at: number,
  due: number,
  message: string | null,
  failures = 0,
) {
  const changedAt = row.status === 'PENDING' ? row.changed_at : at
  await q.run(
    `UPDATE monitors SET status='PENDING',first_failure_at=NULL,flips='[]',flapping_since=NULL,changed_at=?,due_at=?,message=?,failures=?,
      lease_until=NULL,lease_id=NULL WHERE id=?`,
    [changedAt, due, message, failures, row.id],
  )
  if (row.status !== 'PENDING')
    await journal.append(q, {
      monitorId: row.id,
      previous: row.status,
      status: 'PENDING',
      at,
      failures,
      message: message ?? 'Maintenance ended',
      severity: settings(row).severity,
    })
  row.first_failure_at = row.flapping_since = null
  row.flips = '[]'
  row.status = 'PENDING'
  row.changed_at = changedAt
  row.due_at = due
  row.failures = failures
  row.message = message
}

export async function syncMaintenance(
  q: Query,
  journal: Journal,
  row: MonitorRow,
  windows: Maintenance[],
  now: number,
) {
  // A restart, a late check or an expired lease can skip a whole window.
  // Advance due_at past each merged interval so it cannot be replayed.
  if (row.paused || row.due_at > now) return false
  let changed = false
  if (row.status === 'MAINTENANCE' && !maintenanceAt(windows, row.due_at)) {
    await pending(q, journal, row, row.due_at, row.due_at, null)
    changed = true
  }
  for (const w of windows) {
    if (w.startsAt > now) break
    if (w.endsAt <= row.due_at) continue
    const until = maintenanceAt(windows, w.startsAt) ?? w.endsAt
    await suspend(q, journal, row, until, w.startsAt)
    changed = true
    if (until > now) break
    await pending(q, journal, row, until, until, null)
  }
  return changed
}

/** The caller owns the monitor row lock for the entire edit. Never round-trip
 * provider fields, credentials or routing settings for a calendar operation. */
export async function changeMaintenance(
  q: Query,
  journal: Journal,
  row: MonitorRow,
  windows: Maintenance[],
  now: number,
  entries: Maintenance[] | null,
) {
  const active = maintenanceAt(windows, now)
  let updated: Maintenance[]
  let first: Maintenance | undefined
  if (entries) {
    if (entries.some((w) => w.endsAt <= now)) throw new Problem(400, 'window_expired')
    const additions = entries.filter(
      (entry) =>
        !windows.some(
          (w) => w.startsAt === entry.startsAt && w.endsAt === entry.endsAt && w.title === entry.title,
        ),
    )
    if (!additions.length) return false
    if (windows.length + additions.length > maintenanceLimit) throw new Problem(409, 'maintenance_limit')
    first = additions[0]
    updated = [...windows, ...additions]
  } else {
    if (!active) return false
    // End only intervals that have started. An interval starting at exactly
    // this instant has no elapsed portion to preserve.
    updated = windows
      .filter((w) => w.startsAt !== now)
      .map((w) => (w.startsAt < now && w.endsAt > now ? { ...w, endsAt: now } : w))
  }
  const crossed = await syncMaintenance(q, journal, row, windows, now)
  await replaceWindows(q, row.id, updated)
  if (row.paused) return 'preserve'
  // Only interrupt probes whose lease can overlap the new window. The
  // completion transaction will read the new calendar for the next deadline.
  if (
    !crossed &&
    first &&
    row.lease_id &&
    row.lease_until &&
    first.startsAt > Math.max(row.lease_until, now)
  )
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
  if (until || leaving)
    await q.run("UPDATE monitors SET first_failure_at=NULL,flips='[]',flapping_since=NULL WHERE id=?", [
      row.id,
    ])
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
