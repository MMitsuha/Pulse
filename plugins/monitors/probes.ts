import type { Context } from 'cordis'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { Problem, requireValue, type Query } from '@pulse/sdk'
import { digest, secret } from '@pulse/server'
import { maintenanceAt, type RegionalProbe, type RegionalSample } from '@pulse/types'
import { getWindows, settings, type MonitorRow } from './records'

const registration = z.strictObject({
  region: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[^\p{Cc}]+$/u),
})
const token = z.string().regex(/^[\w-]{43}$/)
const claim = z.strictObject({ token, provider: z.string().min(1).max(64) })
const report = z.strictObject({
  token,
  lease: z.string().uuid(),
  ok: z.boolean(),
  degraded: z.boolean().optional(),
  latencyMs: z.number().int().min(0).max(120000),
  code: z.number().int().min(100).max(599).optional(),
})

interface ProbeRow {
  id: string
  region: string
  samples: string
  created_at: number
  disabled: number
  lease_id: string | null
  lease_until: number | null
  next_at: number
  revision: number | null
}
function summary(row: ProbeRow, suspended: boolean, staleAt: number): RegionalProbe {
  const samples: RegionalSample[] = JSON.parse(row.samples)
  const last = samples.at(-1)
  const status = row.disabled
    ? 'DISABLED'
    : suspended
      ? 'SUSPENDED'
      : (last?.at ?? row.created_at) < staleAt
        ? 'STALE'
        : !last
          ? 'PENDING'
          : !last.ok
            ? 'DOWN'
            : last.degraded
              ? 'DEGRADED'
              : 'UP'
  return { id: row.id, region: row.region, status, samples }
}

export function probeRoutes(ctx: Context) {
  const { db, api, providers } = ctx
  const lock = db.dialect === 'postgres' ? ' FOR UPDATE' : ''
  async function monitor(q: Query, id: string, write = false) {
    return requireValue(
      await q.one<MonitorRow>('SELECT * FROM monitors WHERE id=?' + (write ? lock : ''), [id]),
    )
  }
  async function grant(q: Query, key: string) {
    const hash = digest(key)
    const ref = await q.one<{ monitor_id: string }>(
      'SELECT monitor_id FROM monitor_probes WHERE token_hash=?',
      [hash],
    )
    if (!ref) throw new Problem(401, 'unauthorized')
    // Lock in the same order as a monitor edit, and recheck revocation under lock.
    const m = await monitor(q, ref.monitor_id, true)
    const probe = await q.one<ProbeRow>('SELECT * FROM monitor_probes WHERE token_hash=?' + lock, [hash])
    if (!probe) throw new Problem(401, 'unauthorized')
    const now = Date.now()
    const windows = (await getWindows(q, m.id)).get(m.id) ?? []
    const suspended = !!(
      probe.disabled ||
      m.paused ||
      !providers.monitors.has(m.provider) ||
      maintenanceAt(windows, now)
    )
    return { m, probe, now, windows, suspended, def: settings(m) }
  }
  api.route(ctx, 'GET', '/monitors/:id/probes', 'read', ({ params }) =>
    db.tx(async (q) => {
      const m = await monitor(q, params.id)
      const now = Date.now()
      const windows = (await getWindows(q, m.id)).get(m.id) ?? []
      const suspended = !!(
        m.paused ||
        !providers.monitors.has(m.provider) ||
        maintenanceAt(windows, now)
      )
      const { intervalSec, timeoutMs } = settings(m)
      const rows = await q.all<ProbeRow>(
        'SELECT id,region,created_at,disabled,samples FROM monitor_probes WHERE monitor_id=? ORDER BY region',
        [m.id],
      )
      return rows.map((row) =>
        summary(row, suspended, now - Math.max(60000, intervalSec * 3000 + timeoutMs)),
      )
    }, 'snapshot'),
  )
  api.route(ctx, 'POST', '/monitors/:id/probes', 'admin', async ({ params, body }) => {
    const { region } = registration.parse(body)
    const key = secret(),
      id = randomUUID()
    await db.tx(async (q) => {
      const m = await monitor(q, params.id, true)
      if (!['http', 'tls', 'tcp', 'dns', 'websocket', 'ping'].includes(m.provider))
        throw new Problem(400, 'probe_unsupported')
      const count = await q.one<{ n: number }>(
        'SELECT COUNT(*) AS n FROM monitor_probes WHERE monitor_id=?',
        [m.id],
      )
      if (Number(count?.n) >= 32) throw new Problem(409, 'probe_limit')
      if (
        !(await q.run(
          'INSERT INTO monitor_probes(id,monitor_id,region,token_hash,created_at,next_at) VALUES(?,?,?,?,?,0) ON CONFLICT(monitor_id,region) DO NOTHING',
          [id, m.id, region, digest(key), Date.now()],
        ))
      )
        throw new Problem(409, 'probe_region_taken')
    })
    return { id, token: key }
  })
  api.route(ctx, 'DELETE', '/probes/:id', 'admin', async ({ params }) => {
    if (!(await db.run('DELETE FROM monitor_probes WHERE id=?', [params.id])))
      throw new Problem(404, 'not_found')
  })

  // Agents have no account access. A token authorizes one monitor and one
  // region. The control plane never transmits a destination or credentials.
  api.route(ctx, 'POST', '/probe/claim', 'public', ({ body }) =>
    db.tx(async (q) => {
      const data = claim.parse(body)
      const { m, probe, now, windows, suspended, def } = await grant(q, data.token)
      if (data.provider !== m.provider) throw new Problem(409, 'probe_type_mismatch')
      if (suspended) return { suspended: true, waitMs: 30000 }
      const due = Math.max(probe.next_at, probe.lease_until ?? 0)
      if (due > now) return { waitMs: due - now }
      const lease = randomUUID()
      const boundary = windows.find((w) => w.startsAt > now)?.startsAt ?? Infinity
      const until = Math.min(boundary, now + def.timeoutMs + 15000)
      await q.run('UPDATE monitor_probes SET lease_id=?,lease_until=?,revision=?,next_at=? WHERE id=?', [
        lease,
        until,
        m.revision,
        now + def.intervalSec * 1000,
        probe.id,
      ])
      return { lease, timeoutMs: Math.min(def.timeoutMs, until - now), intervalSec: def.intervalSec }
    }),
  )
  api.route(ctx, 'POST', '/probe/report', 'public', ({ body }) =>
    db.tx(async (q) => {
      const data = report.parse(body)
      const { m, probe, now, suspended, def } = await grant(q, data.token)
      if (
        suspended ||
        probe.lease_id !== data.lease ||
        !probe.lease_until ||
        probe.lease_until <= now ||
        probe.revision !== m.revision
      )
        throw new Problem(409, 'probe_lease_expired')
      const samples: RegionalSample[] = JSON.parse(probe.samples)
      const { ok, latencyMs, code } = data
      const degraded =
        ok && (!!data.degraded || (def.responseThresholdMs > 0 && latencyMs > def.responseThresholdMs))
      samples.push({ at: now, ok, degraded, latencyMs, code })
      await q.run(
        'UPDATE monitor_probes SET samples=?,lease_id=NULL,lease_until=NULL,next_at=? WHERE id=?',
        [JSON.stringify(samples.slice(-36)), now + def.intervalSec * 1000, probe.id],
      )
      return { accepted: true, waitMs: def.intervalSec * 1000 }
    }),
  )
}
