import { randomUUID } from 'node:crypto'
import { counts } from './query'
import { incidentReport } from './report'
import { definePlugin, Problem, requireValue, worker } from '@pulse/sdk'
import { incidentNoteSchema, type MonitorEvent } from '@pulse/types'
import { applyEvent, load, list, note, schedule } from './store'

export const incidentPlugin = definePlugin({
  id: 'incident',
  name: 'Incident management',
  kind: 'service',
  version: '1.0.0',
  inject: ['api', 'db', 'bus', 'log'],
  fields: [],
  apply(ctx) {
    const { api, db, bus } = ctx
    const notify = (id?: string) => {
      bus.emit('changed', 'incidents', id)
      bus.emit('incidents')
    }
    async function drain() {
      for (let batch = 0; batch < 20 && !ctx.fiber.signal.aborted; batch++) {
        const { count, changed } = await db.tx(async (q) => {
          const rows = await q.all<{ id: number; payload: string }>(
            'SELECT id,payload FROM events WHERE processed_at IS NULL ORDER BY id LIMIT 100' +
              (db.dialect === 'postgres' ? ' FOR UPDATE' : ''),
          )
          const now = Date.now()
          let changed = false
          for (const item of rows) {
            const id = await applyEvent(q, JSON.parse(item.payload))
            if (id) changed = true
            await q.run('UPDATE events SET processed_at=? WHERE id=?', [now, item.id])
          }
          return { count: rows.length, changed }
        })
        if (changed) notify()
        if (count < 100) return
      }
    }
    ctx.provide('incidents', { load, drain })
    const wake = worker(ctx, 1500, drain)
    bus.on('results', wake)
    api.route(ctx, 'GET', '/incidents', 'read', ({ query }) => list(db, query))
    api.route(ctx, 'GET', '/incidents/counts', 'read', ({ query }) => counts(db, query))
    api.route(ctx, 'GET', '/incidents/:id/report', 'read', ({ params, query }) =>
      incidentReport(db, params.id, query),
    )
    api.route(ctx, 'POST', '/incidents/:id/notes', 'incidents:write', async ({ params, user, body }) => {
      const { text } = incidentNoteSchema.parse(body)
      const entry = {
        id: randomUUID(),
        at: Date.now(),
        kind: 'note',
        detail: text,
        author: user!.username,
      }
      const saved = await db.run(
        `INSERT INTO incident_history(id,incident_id,at,kind,detail,author)
       SELECT ?,id,?,?,?,? FROM incidents WHERE id=?`,
        [entry.id, entry.at, entry.kind, entry.detail, entry.author, params.id],
      )
      if (!saved) throw new Problem(404, 'not_found')
      // Notes update readers only. Do not enqueue a new alert or touch the incident clock.
      bus.emit('changed', 'incidents', params.id)
      return entry
    })
    api.route(ctx, 'GET', '/incidents/metrics', 'read', async () => {
      const row = await db.one<Record<string, number | null>>(
        `SELECT COUNT(*) total,AVG(started_at-first_failure_at) detect,
       AVG(acknowledged_at-started_at) ack, AVG(notified_at-started_at) delay,
       AVG(CASE WHEN resolution='recovered' THEN ended_at-COALESCE(first_failure_at,started_at) END) recovery,
       AVG(CASE WHEN acknowledged_at IS NULL THEN 0.0 ELSE 100.0 END) ack_rate,
       AVG(CASE WHEN ended_at IS NOT NULL THEN CASE WHEN resolution='recovered' THEN 100.0 ELSE 0.0 END END) auto_rate
       FROM incidents WHERE started_at>=? AND started_at<=?`,
        [Date.now() - 30 * 86400000, Date.now()],
      )
      const metric = (k: string) => (row?.[k] == null ? null : Math.round(Number(row[k])))
      return {
        total: metric('total'),
        mttdMs: metric('detect'),
        mttaMs: metric('ack'),
        mttrMs: metric('recovery'),
        notificationDelayMs: metric('delay'),
        ackRate: metric('ack_rate'),
        autoRecoveryRate: metric('auto_rate'),
      }
    })
    api.route(ctx, 'GET', '/incidents/:id', 'read', ({ params }) =>
      db.tx(async (q) => {
        const { incident } = requireValue(await load(q, params.id))
        const history = await q.all(
          'SELECT id,at,kind,detail,author FROM incident_history WHERE incident_id=? ORDER BY at,id',
          [params.id],
        )
        return { ...incident, history }
      }, 'snapshot'),
    )
    api.route(ctx, 'GET', '/events', 'read', async ({ query }) => {
      const monitorId = query.get('monitorId')
      const data = await db.all<{ id: number; payload: string; kind: string }>(
        'SELECT id,kind,payload FROM events ' +
          (monitorId ? 'WHERE monitor_id=? ' : '') +
          'ORDER BY id DESC LIMIT 200',
        monitorId ? [monitorId] : [],
      )
      return data.map((row) => ({
        id: row.id,
        kind: row.kind,
        ...(JSON.parse(row.payload) as MonitorEvent),
      }))
    })
    api.route(ctx, 'POST', '/incidents/:id/:action', 'incidents:write', async ({ params, user }) => {
      const { id, action } = params
      const now = Date.now()
      const actor = user!.username
      if (!['acknowledge', 'resolve'].includes(action)) throw new Problem(404, 'not_found')
      await db.tx(async (q) => {
        const ack = action === 'acknowledge'
        const changed = await q.run(
          ack
            ? "UPDATE incidents SET status='acknowledged',acknowledged_at=?,acknowledged_by=?,updated_at=? WHERE id=? AND status='open'"
            : "UPDATE incidents SET status='resolved',ended_at=?,resolved_by=?,updated_at=?,resolution='manual' WHERE id=? AND ended_at IS NULL",
          [now, actor, now, id],
        )
        if (!changed) throw new Problem(409, 'incident_not_active')
        await note(q, id, ack ? 'acknowledged' : 'resolved', now, actor)
        await schedule(q, id, now)
      })
      notify(id)
    })
  },
})
