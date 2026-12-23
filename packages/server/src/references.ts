import { Problem, type Query } from '@pulse/sdk'
import type { AlertRule, MonitorSettings, StatusPageInput } from '@pulse/types'

/** A shortened maintenance window invalidates deadlines derived from the old
 * calendar. Keep the original retry/group delay. Dispatch still checks every policy. */
export async function recheckWindows(q: Query, ids: string[], now: number) {
  if (!ids.length) return
  const targets = ids.map(() => '?').join(',')
  await q.run(
    `UPDATE deliveries SET due_at=not_before
    WHERE status IN ('pending','retry') AND not_before IS NOT NULL AND due_at>not_before
    AND id IN (SELECT delivery_id FROM delivery_sources WHERE monitor_id IN (${targets}))`,
    ids,
  )
  await q.run(
    `UPDATE alert_work SET due_at=? WHERE due_at>?
    AND incident_id IN (SELECT id FROM incidents WHERE monitor_id IN (${targets}))`,
    [now, now, ...ids],
  )
}

/** Relational constraints for references held in portable JSON columns. Run inside
 * the deletion transaction on either driver, including when a UI plugin is off. */
export async function detachMonitors(q: Query, ids: string[]) {
  const deleted = new Set(ids)
  const monitors = await q.all<{ id: string; definition: string }>('SELECT id,definition FROM monitors')
  for (const row of monitors) {
    if (deleted.has(row.id)) continue
    const { dependsOn } = JSON.parse(row.definition) as MonitorSettings
    if (dependsOn?.some((id) => deleted.has(id))) throw new Problem(409, 'monitor_in_dependency')
  }
  const rules = await q.all<{ definition: string }>('SELECT definition FROM alert_rules')
  for (const row of rules) {
    const { monitorIds } = JSON.parse(row.definition) as AlertRule
    // An empty list means all monitors, removing the last target would broaden the rule.
    if (monitorIds.some((id) => deleted.has(id))) throw new Problem(409, 'monitor_in_rule')
  }
  const pages = await q.all<{ id: string; definition: string; updated_at: number }>(
    'SELECT id,definition,updated_at FROM status_pages',
  )
  for (const row of pages) {
    const definition = JSON.parse(row.definition) as StatusPageInput
    const services = definition.services.filter((service) => !deleted.has(service.monitorId))
    if (services.length === definition.services.length) continue
    const updated = await q.run(
      'UPDATE status_pages SET definition=?,updated_at=? WHERE id=? AND updated_at=?',
      [
        JSON.stringify({ ...definition, services }),
        Math.max(Date.now(), row.updated_at + 1),
        row.id,
        row.updated_at,
      ],
    )
    if (!updated) throw new Problem(409, 'conflict')
  }
}
