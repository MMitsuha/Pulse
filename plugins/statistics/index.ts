import { dailyRetentionMs, day, history, hour, ratios } from './window'
import { monthlyReport, percentiles } from './reports'
import { z } from 'zod'
import { definePlugin, type Metrics } from '@pulse/sdk'
import { states, type Status } from '@pulse/types'

const periodSchema = z.enum(['24h', '7d', '30d', '90d'])
const period = (value: string | null) => periodSchema.parse(value ?? '24h')
export const statisticsPlugin = definePlugin({
  id: 'statistics',
  name: 'Metrics',
  kind: 'service',
  version: '1.0.0',
  protected: true,
  inject: ['db', 'api'],
  fields: [],
  apply(ctx) {
    const { db, api } = ctx
    const metrics: Metrics = {
      async record(q, monitorId, at, result) {
        const latency = result.latencyMs ?? 0
        for (const step of [hour, day]) {
          await q.run(
            `INSERT INTO metrics(monitor_id,period,bucket,samples,successes,latency_sum,latency_max) VALUES(?,?,?,1,?,?,?)
        ON CONFLICT(monitor_id,period,bucket) DO UPDATE SET samples=metrics.samples+1,
         successes=metrics.successes+excluded.successes,latency_sum=metrics.latency_sum+excluded.latency_sum,
         latency_max=CASE WHEN metrics.latency_max>excluded.latency_max THEN metrics.latency_max ELSE excluded.latency_max END`,
            [
              monitorId,
              step === hour ? 'hour' : 'day',
              Math.floor(at / step) * step,
              +result.ok,
              latency,
              latency,
            ],
          )
        }
      },
      history: (range, id, now) => history(db, range, id, now),
      ratios: (q, id) => ratios(q, Date.now(), id),
      async purge(now = Date.now(), retentionDays = 30) {
        const cutoff = now - retentionDays * day
        for (const table of ['monitor_results', 'events']) {
          const filter = table === 'events' ? 'AND processed_at IS NOT NULL' : ''
          while (!ctx.fiber.signal.aborted) {
            const deleted = await db.run(
              `DELETE FROM ${table} WHERE id IN (SELECT id FROM ${table} WHERE at<? ${filter} LIMIT 5000)`,
              [cutoff],
            )
            if (deleted < 5000) break
            await new Promise<void>((resolve) => setImmediate(resolve))
          }
        }
        await db.run(
          "DELETE FROM metrics WHERE (period='hour' AND bucket<?) OR (period='day' AND bucket<?)",
          [now - 90 * day, now - dailyRetentionMs],
        )
        await db.run('DELETE FROM telegram_updates WHERE at<?', [now - 7 * day])
        await db.run('DELETE FROM sessions WHERE expires_at<=?', [now])
      },
    }
    ctx.provide('metrics', metrics)
    api.route(ctx, 'GET', '/overview', 'read', ({ query }) =>
      db.tx(async (q) => {
        const data = await history(q, period(query.get('range')))
        const counts = Object.fromEntries(states.map((s) => [s, 0])) as Record<Status, number>
        for (const row of await q.all<{ status: Status; n: number }>(
          'SELECT status,COUNT(*) AS n FROM monitors GROUP BY status',
        ))
          counts[row.status] = row.n
        return { ...data, counts, total: Object.values(counts).reduce((a, b) => a + b, 0) }
      }, 'snapshot'),
    )
    api.route(ctx, 'GET', '/history/:id', 'read', ({ params, query }) =>
      metrics.history(period(query.get('range')), params.id),
    )
    api.route(ctx, 'GET', '/reports/monthly', 'read', ({ query }) =>
      db.tx((q) => monthlyReport(q, query), 'snapshot'),
    )
    api.route(ctx, 'GET', '/percentiles', 'read', ({ query }) => {
      const range = period(query.get('range'))
      const id = z
        .string()
        .uuid()
        .optional()
        .parse(query.get('monitorId') ?? undefined)
      return db.tx((q) => percentiles(q, range, id), 'snapshot')
    })
  },
})
