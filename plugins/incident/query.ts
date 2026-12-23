import { z } from 'zod'
import { historyQuery } from '@pulse/server'
import type { Query } from '@pulse/sdk'
import { incidentStates, levels, type IncidentCounts } from '@pulse/types'

export function issueFilters(query: URLSearchParams, countsOnly = false) {
  const { conditions, params, limit } = historyQuery(query, 'incidents')
  const { status, monitorId, severity, q } = z
    .object({
      status: z.enum(incidentStates).optional(),
      monitorId: z.string().max(128).optional(),
      severity: z.enum(levels).optional(),
      q: z.string().trim().max(120).optional(),
    })
    .parse(Object.fromEntries(query))
  if (status && !countsOnly) {
    conditions.push('i.status=?')
    params.push(status)
  }
  if (monitorId) {
    conditions.push('i.monitor_id=?')
    params.push(monitorId)
  }
  if (severity) {
    conditions.push('i.severity=?')
    params.push(severity)
  }
  if (q) {
    conditions.push("LOWER(m.name) LIKE LOWER(?) ESCAPE '@'")
    params.push('%' + q.replace(/[@_%]/g, '@$&') + '%')
  }
  const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : ''
  return { where, params, limit }
}

export async function counts(db: Query, query: URLSearchParams): Promise<IncidentCounts> {
  const filters = new URLSearchParams(query)
  filters.delete('before')
  filters.delete('limit')
  const { where, params } = issueFilters(filters, true)
  const rows = await db.all<{ status: keyof IncidentCounts; total: number }>(
    'SELECT i.status,COUNT(*) AS total FROM incidents i JOIN monitors m ON m.id=i.monitor_id' +
      where +
      ' GROUP BY i.status',
    params,
  )
  const result: IncidentCounts = { open: 0, acknowledged: 0, resolved: 0 }
  for (const row of rows) result[row.status] = Number(row.total)
  return result
}
