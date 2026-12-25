import { issueFilters } from './query'
import { randomUUID } from 'node:crypto'
import type { Incident, MonitorEvent, Severity, Status } from '@pulse/types'
import type { Incidents, Query } from '@pulse/sdk'
interface Row {
  id: string
  monitor_id: string
  monitor_name: string
  severity: Severity
  status: Incident['status']
  first_failure_at: number | null
  notified_at: number | null
  muted_until: number | null
  flapping_since: number | null
  started_at: number
  updated_at: number
  ended_at: number | null
  acknowledged_at: number | null
  acknowledged_by: string | null
  resolved_by: string | null
  resolution: Incident['resolution']
  failures: number
  message: string
  last_status: Status
  current_status: Status
  definition: string
}
const join = `SELECT i.*,m.flapping_since,m.name AS monitor_name,m.status AS current_status,m.definition FROM incidents i JOIN monitors m ON m.id=i.monitor_id`
function model(r: Row): Incident {
  return {
    id: r.id,
    monitorId: r.monitor_id,
    monitorName: r.monitor_name,
    status: r.status,
    severity: r.severity,
    firstFailureAt: r.first_failure_at,
    detectedAt: r.started_at,
    notifiedAt: r.notified_at,
    mutedUntil: r.muted_until,
    recoveredAt: r.resolution === 'recovered' ? r.ended_at : null,
    resolvedAt: r.ended_at,
    startedAt: r.started_at,
    updatedAt: r.updated_at,
    endedAt: r.ended_at,
    acknowledgedAt: r.acknowledged_at,
    acknowledgedBy: r.acknowledged_by,
    resolvedBy: r.resolved_by,
    resolution: r.resolution,
    failures: r.failures,
    message: r.message,
    lastStatus: r.last_status,
  }
}
export const load: Incidents['load'] = async (q, id) => {
  const row = await q.one<Row>(join + ' WHERE i.id=?', [id])
  return row
    ? {
        incident: model(row),
        monitor: JSON.parse(row.definition),
        current: row.current_status,
        flappingSince: row.flapping_since,
      }
    : undefined
}
export async function list(q: Query, query: URLSearchParams) {
  const { where, params, limit } = issueFilters(query)
  return (
    await q.all<Row>(join + where + ' ORDER BY i.started_at DESC,i.id DESC LIMIT ?', [...params, limit])
  ).map(model)
}
export async function note(q: Query, id: string, kind: string, at: number, detail: string) {
  await q.run('INSERT INTO incident_history(id,incident_id,at,kind,detail) VALUES(?,?,?,?,?)', [
    randomUUID(),
    id,
    at,
    kind,
    detail,
  ])
}
export async function schedule(q: Query, id: string, at: number) {
  await q.run(
    'INSERT INTO alert_work(incident_id,due_at) VALUES(?,?) ON CONFLICT(incident_id) DO UPDATE SET due_at=excluded.due_at',
    [id, at],
  )
}
export async function applyEvent(q: Query, e: MonitorEvent) {
  const issue = await q.one<Row>('SELECT * FROM incidents WHERE monitor_id=? AND ended_at IS NULL', [
    e.monitorId,
  ])
  if (e.configuration) {
    if (!issue) return
    await q.run('UPDATE incidents SET severity=? WHERE id=?', [e.severity, issue.id])
    await schedule(q, issue.id, e.at)
    return issue.id
  }
  if (e.status === 'DOWN' || e.status === 'DEGRADED') {
    // A manually closed incident stays closed through identical observations until a fresh transition.
    if (!issue && e.previous === e.status) return
    const id = issue?.id ?? randomUUID()
    const consecutive = e.previous === 'DEGRADED' && issue?.last_status === 'DEGRADED'
    const count = e.status === 'DOWN' ? e.failures : consecutive ? issue.failures + 1 : 1
    if (!issue) {
      await q.run(
        `INSERT INTO incidents(id,monitor_id,status,severity,started_at,updated_at,failures,message,last_status,first_failure_at)
     VALUES(?,?,'open',?,?,?,?,?,?,?)`,
        [id, e.monitorId, e.severity, e.at, e.at, count, e.message, e.status, e.firstFailureAt ?? e.at],
      )
      await note(q, id, 'opened', e.at, e.message)
    } else {
      await q.run(
        'UPDATE incidents SET updated_at=?,severity=?,failures=?,message=?,last_status=? WHERE id=?',
        [e.at, e.severity, count, e.message, e.status, id],
      )
      if (issue.last_status !== e.status) await note(q, id, 'changed', e.at, e.status)
    }
    await schedule(q, id, e.at)
    return id
  }
  if (!issue) return
  if (e.status === 'UP') {
    await q.run(
      "UPDATE incidents SET status='resolved',ended_at=?,updated_at=?,resolved_by='system',resolution='recovered' WHERE id=?",
      [e.at, e.at, issue.id],
    )
    await note(q, issue.id, 'recovered', e.at, e.message)
  } else {
    await note(q, issue.id, 'suspended', e.at, e.status)
  }
  await schedule(q, issue.id, e.at)
  return issue.id
}
