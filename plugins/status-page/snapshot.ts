import type { Query } from '@pulse/sdk'
import {
  states,
  statusHistoryDays,
  type PublicService,
  type PublicStatusPage,
  type Status,
  type StatusPageInput,
} from '@pulse/types'

const day = 86400000
type Metric = { monitor_id: string; bucket: number; samples: number; successes: number }
type Window = { monitor_id: string; starts_at: number; ends_at: number }
type Incident = { monitor_id: string; started_at: number; ended_at: number | null }

function forMonitor<T extends { monitor_id: string }>(rows: T[]) {
  const index = new Map<string, T[]>()
  for (const row of rows) {
    const items = index.get(row.monitor_id) ?? []
    items.push(row)
    index.set(row.monitor_id, items)
  }
  return index
}

function availability(start: number, rows: Metric[]) {
  const history = Array.from({ length: statusHistoryDays }, (_, index) => ({
    at: start + index * day,
    uptime: null as number | null,
  }))
  let samples = 0,
    successes = 0
  for (const row of rows) {
    const point = history[(row.bucket - start) / day]
    if (!point || !row.samples) continue
    point.uptime = (100 * row.successes) / row.samples
    samples += row.samples
    successes += row.successes
  }
  return { history, uptime: samples ? (100 * successes) / samples : null }
}

// This projection is the only boundary between private monitor data and anonymous clients.
export async function snapshot(
  q: Query,
  page: StatusPageInput,
  asOf: number,
): Promise<PublicStatusPage> {
  const result: PublicStatusPage = {
    title: page.title,
    description: page.description,
    themeColor: page.themeColor,
    logo: page.logo,
    notices: page.notices.map(({ kind, title, body, startsAt, endsAt }) => ({
      kind,
      title,
      body,
      startsAt,
      endsAt,
    })),
    groups: [],
    asOf,
  }
  if (!page.services.length) return result
  const ids = page.services.map((s) => s.monitorId)
  const placeholders = ids.map(() => '?').join(',')
  const today = Math.floor(asOf / day) * day
  const start = today - (statusHistoryDays - 1) * day
  const monitors = await q.all<{ id: string; status: Status }>(
    `SELECT m.id, CASE WHEN m.checked_at>? AND m.status IN ('UP','DOWN','DEGRADED')
      THEN COALESCE((SELECT status FROM monitor_results r WHERE r.monitor_id=m.id AND r.at<=?
                    ORDER BY r.at DESC,r.id DESC LIMIT 1),'PENDING')
      ELSE m.status END AS status FROM monitors m WHERE m.id IN (${placeholders})`,
    [asOf, asOf, ...ids],
  )
  const statuses = new Map(monitors.map((row) => [row.id, row.status]))
  const metrics = forMonitor(
    await q.all<Metric>(
      `WITH future AS (
        SELECT DISTINCT monitor_id FROM monitor_results WHERE at>? AND at<? AND monitor_id IN (${placeholders})
       )
       SELECT monitor_id, bucket, samples, successes FROM metrics
       WHERE monitor_id IN (${placeholders}) AND period='day' AND bucket BETWEEN ? AND ?
         AND (bucket<>? OR monitor_id NOT IN (SELECT monitor_id FROM future))
       UNION ALL
       SELECT monitor_id,CAST(? AS BIGINT),COUNT(*),SUM(ok) FROM monitor_results
         WHERE monitor_id IN (SELECT monitor_id FROM future) AND at>=? AND at<=? GROUP BY monitor_id`,
      [asOf, today + day, ...ids, ...ids, start, today, today, today, today, asOf],
    ),
  )
  const windows = forMonitor(
    await q.all<Window>(
      `SELECT monitor_id, starts_at, ends_at FROM maintenance_windows
       WHERE monitor_id IN (${placeholders}) AND ends_at > ? ORDER BY starts_at`,
      [...ids, asOf],
    ),
  )
  const incidents = forMonitor(
    await q.all<Incident>(
      `SELECT monitor_id, started_at, ended_at FROM (
       SELECT monitor_id, started_at, ended_at,
         ROW_NUMBER() OVER (PARTITION BY monitor_id ORDER BY started_at DESC) AS rn
       FROM incidents WHERE monitor_id IN (${placeholders}) AND started_at <= ? AND (ended_at IS NULL OR ended_at > ?)
     ) AS recent WHERE rn <= 10 ORDER BY started_at DESC`,
      [...ids, asOf, start],
    ),
  )

  const groups = new Map<string, PublicService[]>()
  for (const { monitorId, group, name } of page.services) {
    const raw = statuses.get(monitorId)
    if (!raw) continue // Deleted monitors never fall back to an internal ID or label.
    const maintenance = (windows.get(monitorId) ?? []).map((w) => ({
      startsAt: w.starts_at,
      endsAt: w.ends_at,
    }))
    let status: Status = states.includes(raw) ? raw : 'PENDING'
    if (status !== 'PAUSED' && maintenance.some((w) => w.startsAt <= asOf)) status = 'MAINTENANCE'
    else if (status === 'MAINTENANCE') status = 'PENDING'
    const services = groups.get(group) ?? []
    services.push({
      name,
      status,
      ...availability(start, metrics.get(monitorId) ?? []),
      maintenance,
      incidents: (incidents.get(monitorId) ?? []).map((i) => ({
        startsAt: i.started_at,
        endsAt: i.ended_at !== null && i.ended_at <= asOf ? i.ended_at : null,
      })),
    })
    groups.set(group, services)
  }
  result.groups = Array.from(groups, ([name, services]) => ({ name, services }))
  return result
}
