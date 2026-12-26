import type { Bind, Query } from '@pulse/sdk'
import type { MetricPoint, Period } from '@pulse/types'

export const hour = 3_600_000
export const day = 24 * hour
export const dailyRetentionMs = 730 * day
const periods: Record<Period, number> = { '24h': 24, '7d': 7, '30d': 30, '90d': 90 }
interface Counts {
  samples: number
  successes: number
  latency: number
  max_ms: number
}

// A rolling day normally intersects 25 hourly buckets. Retain the precise partial
// first hour from raw samples. The retention plugin keeps at least one full day.
export function source(range: Period | { from: number }, now: number, id?: string) {
  const step = range === '24h' ? hour : day
  const last = Math.floor(now / step) * step
  const lower =
    typeof range === 'object'
      ? range.from
      : range === '24h'
        ? now - day
        : last - (periods[range] - 1) * step
  const firstFull = Math.ceil(lower / step) * step
  const filter = id ? ' AND monitor_id=?' : ''
  const ids = id ? [id] : []
  // Usually the final bucket is already exact. Only re-read it for monitors
  // with later samples (historical queries or a backwards clock adjustment).
  const args: Bind[] = [
    now,
    last + step,
    ...ids,
    step === hour ? 'hour' : 'day',
    firstFull,
    last,
    ...ids,
    last,
    last,
    last,
    now,
  ]
  let sql = `WITH future AS (
      SELECT DISTINCT monitor_id FROM monitor_results WHERE at>? AND at<?${filter}
    )
    SELECT monitor_id,bucket,samples,successes,latency_sum,latency_max FROM metrics
    WHERE period=? AND bucket BETWEEN ? AND ?${filter}
      AND (bucket<>? OR monitor_id NOT IN (SELECT monitor_id FROM future))
    UNION ALL SELECT monitor_id,CAST(? AS BIGINT),COUNT(*),SUM(ok),SUM(latency_ms),MAX(latency_ms)
    FROM monitor_results WHERE monitor_id IN (SELECT monitor_id FROM future)
      AND at>=? AND at<=? GROUP BY monitor_id`
  const times: number[] = []
  if (lower < firstFull) {
    times.push(lower)
    sql += ` UNION ALL SELECT monitor_id,CAST(? AS BIGINT) AS bucket,COUNT(*),SUM(ok),SUM(latency_ms),MAX(latency_ms)
   FROM monitor_results WHERE at>=? AND at<?${filter} GROUP BY monitor_id`
    args.push(lower, lower, firstFull, ...ids)
  }
  for (let t = firstFull; t <= last; t += step) times.push(t)
  return { sql, args, times }
}
export function samplesByMonitor(range: Period | { from: number }, now: number, id?: string) {
  const { sql, args } = source(range, now, id)
  return {
    sql: `SELECT monitor_id,SUM(samples) AS samples,SUM(successes) AS successes
          FROM (${sql}) b GROUP BY monitor_id`,
    args,
  }
}
export async function ratios(q: Query, now: number, id?: string) {
  const { sql, args } = samplesByMonitor('24h', now, id)
  const rows = await q.all<{ monitor_id: string; samples: number; successes: number }>(sql, args)
  return new Map(rows.map((r) => [r.monitor_id, (100 * Number(r.successes)) / Number(r.samples)]))
}
export async function history(q: Query, range: Period, id?: string, now = Date.now()) {
  const { sql, args, times } = source(range, now, id)
  const rows = await q.all<Counts & { bucket: number }>(
    `SELECT bucket,SUM(samples) AS samples,SUM(successes) AS successes,
   SUM(latency_sum) AS latency,MAX(latency_max) AS max_ms FROM (${sql}) b GROUP BY bucket`,
    args,
  )
  const values = new Map(rows.map((r) => [Number(r.bucket), r]))
  let samples = 0,
    ok = 0,
    total = 0
  const points = times.map<MetricPoint>((at) => {
    const r = values.get(at)
    if (!r) return { at, samples: 0, uptime: null, latencyMs: null, maxMs: null }
    // pg can return SUM(bigint) as decimal text.
    const n = Number(r.samples),
      success = Number(r.successes),
      sum = Number(r.latency)
    samples += n
    ok += success
    total += sum
    return { at, samples: n, uptime: (success * 100) / n, latencyMs: sum / n, maxMs: r.max_ms }
  })
  return {
    points,
    samples,
    uptime: samples ? (ok * 100) / samples : null,
    latencyMs: samples ? total / samples : null,
  }
}
