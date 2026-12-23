import { z } from 'zod'
import { Problem, requireValue, type Query } from '@pulse/sdk'
import type {
  MonthlyReport,
  Period,
  ReportTotals,
  ResponsePercentiles,
  ServiceReport,
} from '@pulse/types'
import { dailyRetentionMs, history, source } from './window'

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
const targetSchema = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,4})?$/)
  .transform(Number)
  .pipe(z.number().positive().max(100))

interface Counts {
  samples: number
  successes: number
  incidents: number
  downtimeMs: number
  budgetMs: number | null
}

function totals(counts: Counts, target: number): ReportTotals {
  const { samples, successes, budgetMs, downtimeMs } = counts
  const uptime = samples ? (100 * successes) / samples : null
  return {
    ...counts,
    uptime,
    metTarget: uptime === null ? null : uptime >= target,
    remainingMs: budgetMs === null ? null : budgetMs - downtimeMs,
  }
}

type MonitorRow = { id: string; name: string; created_at: number; samples: number; successes: number }
type IncidentRow = { monitor_id: string; started_at: number; ended_at: number | null }

export async function monthlyReport(
  q: Query,
  query: URLSearchParams,
  now = Date.now(),
): Promise<MonthlyReport> {
  const current = new Date(now).toISOString().slice(0, 7)
  const month = monthSchema.parse(query.get('month') ?? current)
  if (month < '1970-01' || month > current) throw new Problem(400, 'invalid_window', 'month')
  const target = targetSchema.parse(query.get('target') ?? '99.9')
  // Four decimal places of a percentage fit exactly in parts per million.
  const allowance = 1_000_000 - Math.round(target * 10_000)
  const [year, index] = month.split('-').map(Number)
  const from = Date.UTC(year, index - 1, 1)
  const inProgress = month === current
  const to = inProgress ? now : Date.UTC(year, index, 1)
  // Closed months exclude midnight on the first of the next month. A live
  // report includes checks completed exactly at the read clock, like history.
  const asOf = inProgress ? now : to - 1
  const { sql, args } = source({ from }, asOf)
  const monitors = await q.all<MonitorRow>(
    `SELECT m.id,m.name,m.created_at,COALESCE(s.samples,0) AS samples,COALESCE(s.successes,0) AS successes
     FROM monitors m LEFT JOIN (
       SELECT monitor_id,SUM(samples) AS samples,SUM(successes) AS successes
       FROM (${sql}) b GROUP BY monitor_id
     ) s ON m.id=s.monitor_id WHERE m.created_at<=? ORDER BY m.name,m.id`,
    [...args, asOf],
  )
  const incidents = await q.all<IncidentRow>(
    `SELECT monitor_id,started_at,ended_at FROM incidents
     WHERE started_at<? AND (ended_at IS NULL OR ended_at>?) ORDER BY monitor_id,started_at`,
    [to, from],
  )
  // Count each incident but charge overlapping intervals only once per service.
  const outages = new Map(
    monitors.map((m) => {
      const start = Math.max(from, m.created_at)
      return [m.id, { start, until: start, incidents: 0, downtimeMs: 0 }]
    }),
  )
  for (const row of incidents) {
    const outage = outages.get(row.monitor_id)
    const end = Math.min(to, row.ended_at ?? to)
    if (!outage || end <= Math.max(outage.start, row.started_at)) continue
    outage.incidents++
    outage.downtimeMs += Math.max(0, end - Math.max(outage.until, row.started_at))
    outage.until = Math.max(outage.until, end)
  }

  const all: Counts = { samples: 0, successes: 0, incidents: 0, downtimeMs: 0, budgetMs: null }
  const services = monitors.map<ServiceReport>((row) => {
    const outage = outages.get(row.id)!
    const samples = Number(row.samples)
    const duration = to - outage.start
    const counts: Counts = {
      samples,
      successes: Number(row.successes),
      incidents: outage.incidents,
      downtimeMs: outage.downtimeMs,
      budgetMs: samples || outage.incidents ? Math.round((duration * allowance) / 1_000_000) : null,
    }
    all.samples += samples
    all.successes += counts.successes
    all.incidents += counts.incidents
    all.downtimeMs += counts.downtimeMs
    if (counts.budgetMs !== null) all.budgetMs = (all.budgetMs ?? 0) + counts.budgetMs
    return { monitorId: row.id, name: row.name, ...totals(counts, target) }
  })
  return {
    month,
    target,
    from,
    to,
    inProgress,
    retentionLimited: from < now - dailyRetentionMs,
    overall: totals(all, target),
    services,
  }
}

export async function percentiles(
  q: Query,
  range: Period,
  id?: string,
  asOf = Date.now(),
): Promise<ResponsePercentiles> {
  if (id) requireValue(await q.one('SELECT id FROM monitors WHERE id=?', [id]))
  const { points, samples: totalSamples } = await history(q, range, id, asOf)
  const from = points[0].at
  // Exact nearest ranks. Order distinct millisecond values, retaining their
  // full frequencies, and return a single row even for the global 90d range.
  const row = await q.one<{
    samples: number
    first_at: number | null
    last_at: number | null
    p95: number | null
    p99: number | null
  }>(
    `WITH frequencies AS (
       SELECT latency_ms, COUNT(*) AS n, MIN(at) AS first_at, MAX(at) AS last_at
       FROM monitor_results WHERE at>=? AND at<=?${id ? ' AND monitor_id=?' : ''}
       GROUP BY latency_ms
     ), ranks AS (
       SELECT latency_ms, first_at, last_at,
         SUM(n) OVER (ORDER BY latency_ms) AS seen, SUM(n) OVER () AS total
       FROM frequencies
     )
     SELECT COALESCE(MAX(total),0) AS samples, MIN(first_at) AS first_at, MAX(last_at) AS last_at,
       MIN(CASE WHEN seen*100 >= total*95 THEN latency_ms END) AS p95,
       MIN(CASE WHEN seen*100 >= total*99 THEN latency_ms END) AS p99 FROM ranks`,
    [from, asOf, ...(id ? [id] : [])],
  )
  const data = requireValue(row)
  return {
    from,
    asOf,
    totalSamples,
    samples: Number(data.samples),
    firstAt: data.first_at,
    lastAt: data.last_at,
    p95Ms: data.p95,
    p99Ms: data.p99,
  }
}
