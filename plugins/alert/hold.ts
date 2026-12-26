import type { Issue, Query } from '@pulse/sdk'

export async function maintenanceUntil(q: Query, monitorId: string, now: number) {
  const window = await q.one<{ until_at: number | null }>(
    'SELECT MAX(ends_at) AS until_at FROM maintenance_windows WHERE monitor_id=? AND starts_at<=? AND ends_at>?',
    [monitorId, now, now],
  )
  return window?.until_at ?? 0
}

export async function holdUntil(q: Query, { monitor, incident, flappingSince }: Issue, now: number) {
  const mute = incident.mutedUntil ?? 0
  if (!monitor.flap?.suppress || flappingSince == null) return mute > now ? mute : 0
  const notified =
    incident.notifiedAt != null ||
    !!(await q.one(
      'SELECT 1 FROM incidents WHERE monitor_id=? AND notified_at IS NOT NULL AND notified_at>=? LIMIT 1',
      [incident.monitorId, flappingSince],
    ))
  return Math.max(mute > now ? mute : 0, notified ? now + 5000 : 0)
}
