import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import { z } from 'zod'
import { snapshotSchema, type Agent, type AgentSnapshot } from '@pulse/types'
import { Problem, requireValue, type Principal, type Query } from '@pulse/sdk'
import { audit, digest, secret } from '@pulse/server'
import { lockDependencies } from './dependencies'
import type { Save } from './changes'

const registration = z.strictObject({
  name: z.string().trim().min(1).max(80),
  intervalSec: z.number().int().min(10).max(3600).default(60),
  autoSync: z.boolean().default(false),
})
const threshold = z.number().min(0).max(100).default(0)
const configSchema = z.strictObject({
  agentId: z.string().uuid(),
  resource: z.string().min(1).max(160).default('host'),
  cpu: threshold,
  memory: threshold,
  disk: threshold,
})
const report = z.strictObject({
  token: z.string().regex(/^[\w-]{43}$/),
  host: z.unknown(),
  resources: z.unknown(),
  errors: z.unknown().optional(),
})
interface Row {
  id: string
  name: string
  created_by: string
  interval_sec: number
  auto_sync: number
  reported_at: number | null
  snapshot: string | null
  events: string
}
function online(r: Row, now: number) {
  return r.reported_at != null && now - r.reported_at <= r.interval_sec * 3000
}
function events(row: Row, next: AgentSnapshot, at: number) {
  const history: Agent['events'] = JSON.parse(row.events)
  if (row.snapshot) {
    const old: AgentSnapshot = JSON.parse(row.snapshot)
    const prior = new Map(old.resources.map((r) => [r.key, r]))
    for (const r of next.resources) {
      const previous = prior.get(r.key)
      if (
        !previous ||
        r.status !== previous.status ||
        r.restarts !== previous.restarts ||
        r.startedAt !== previous.startedAt
      )
        history.unshift({
          at,
          name: r.name,
          change: !previous ? 'discovered' : r.status !== previous.status ? r.status : 'restarted',
        })
      prior.delete(r.key)
    }
    for (const r of prior.values()) history.unshift({ at, name: r.name, change: 'missing' })
  }
  return JSON.stringify(history.slice(0, 60))
}
async function bindings(q: Query, id: string) {
  const rows = await q.all<{ monitor_id: string; resource: string }>(
    'SELECT monitor_id,resource FROM agent_monitors WHERE agent_id=?',
    [id],
  )
  return Object.fromEntries(rows.map((r) => [r.resource, r.monitor_id]))
}
export function agentRoutes(ctx: Context, save: Save) {
  const { db, providers, api, bus } = ctx
  const lock = db.dialect === 'postgres' ? ' FOR UPDATE' : ''
  providers.registerMonitor(ctx, {
    id: 'agent',
    name: 'Pulse Agent',
    fields: [
      { key: 'agentId', label: { zh: '服务器 ID', en: 'Agent ID' }, type: 'text', required: true },
      {
        key: 'resource',
        label: { zh: '资源标识', en: 'Resource key' },
        type: 'text',
        required: true,
        default: 'host',
      },
      ...(['cpu', 'memory', 'disk'] as const).map((key, i) => ({
        key,
        type: 'number' as const,
        min: 0,
        max: 100,
        default: 0,
        label: { zh: ['CPU', '内存', '磁盘'][i] + ' 预警 (%)', en: key + ' threshold (%)' },
        description: { zh: '0 关闭，仅主机检测生效', en: 'Host checks only. Zero disables.' },
      })),
    ],
    validate: (values) => configSchema.parse(values),
    async check({ config, now }) {
      const c = configSchema.parse(config)
      const row = await db.one<Row>('SELECT * FROM agents WHERE id=?', [c.agentId])
      if (!row || !online(row, now) || !row.snapshot) return { ok: false, message: 'Agent offline' }
      const snap: AgentSnapshot = JSON.parse(row.snapshot)
      if (c.resource === 'host') {
        const high = [
          c.cpu && snap.host.cpu >= c.cpu ? 'CPU' : '',
          c.memory && snap.host.memory >= c.memory ? 'Memory' : '',
          c.disk && snap.host.disks?.some((d) => d.used >= c.disk) ? 'Disk' : '',
        ].filter(Boolean)
        return {
          ok: true,
          degraded: high.length > 0,
          message: high.length ? high.join(', ') + ' threshold exceeded' : 'Agent online',
        }
      }
      const resource = snap.resources.find((r) => r.key === c.resource)
      if (!resource) return { ok: false, message: 'Resource missing' }
      return {
        ok: resource.status !== 'DOWN' && resource.status !== 'PENDING',
        degraded: resource.status === 'DEGRADED',
        message: resource.detail || resource.status,
      }
    },
  })
  api.route(ctx, 'GET', '/agents', 'monitors:write', () =>
    db.tx(async (q) => {
      const rows = await q.all<Row>(
        'SELECT id,name,interval_sec,auto_sync,reported_at,snapshot,events FROM agents ORDER BY name',
      )
      const result: Agent[] = []
      for (const r of rows)
        result.push({
          id: r.id,
          name: r.name,
          intervalSec: r.interval_sec,
          autoSync: !!r.auto_sync,
          reportedAt: r.reported_at,
          online: online(r, Date.now()),
          snapshot: r.snapshot ? JSON.parse(r.snapshot) : null,
          bindings: await bindings(q, r.id),
          events: JSON.parse(r.events),
        })
      return result
    }, 'snapshot'),
  )
  api.route(ctx, 'POST', '/agents', 'admin', async ({ body, user }) => {
    const input = registration.parse(body)
    const id = randomUUID(),
      token = secret()
    if (
      !(await db.run(
        'INSERT INTO agents(id,name,interval_sec,auto_sync,created_at,token_hash,created_by) VALUES(?,?,?,?,?,?,?) ON CONFLICT(name) DO NOTHING',
        [id, input.name, input.intervalSec, +input.autoSync, Date.now(), digest(token), user!.id],
      ))
    )
      throw new Problem(409, 'conflict')
    return { id, token }
  })
  api.route(ctx, 'PUT', '/agents/:id', 'admin', async ({ params, body, user }) => {
    const v = registration.parse(body)
    await db.tx(async (q) => {
      if (await q.one('SELECT id FROM agents WHERE name=? AND id<>?', [v.name, params.id]))
        throw new Problem(409, 'conflict')
      if (
        !(await q.run('UPDATE agents SET name=?,auto_sync=?,interval_sec=?,created_by=? WHERE id=?', [
          v.name,
          +v.autoSync,
          v.intervalSec,
          user!.id,
          params.id,
        ]))
      )
        throw new Problem(404, 'not_found')
    })
  })
  api.route(ctx, 'POST', '/agents/:id/rotate', 'admin', async ({ params }) => {
    const token = secret()
    if (!(await db.run('UPDATE agents SET token_hash=? WHERE id=?', [digest(token), params.id])))
      throw new Problem(404, 'not_found')
    return { token }
  })
  api.route(ctx, 'DELETE', '/agents/:id', 'admin', async ({ params }) => {
    await db.tx(async (q) => {
      await lockDependencies(q, db.dialect)
      if (await q.one('SELECT 1 FROM agent_monitors WHERE agent_id=?', [params.id]))
        throw new Problem(409, 'in_use')
      if (!(await q.run('DELETE FROM agents WHERE id=?', [params.id])))
        throw new Problem(404, 'not_found')
    })
  })
  api.route(ctx, 'POST', '/agents/report', 'public', async ({ body }) => {
    const { token, ...input } = report.parse(body)
    const hash = digest(token)
    if (!(await db.one('SELECT id FROM agents WHERE token_hash=?', [hash])))
      throw new Problem(401, 'unauthorized')
    const snapshot = snapshotSchema.parse(input)
    const result = await db.tx(async (q) => {
      await lockDependencies(q, db.dialect)
      const row = requireValue(
        await q.one<Row>('SELECT * FROM agents WHERE token_hash=?' + lock, [hash]),
      )
      const now = Date.now()
      await q.run('UPDATE agents SET reported_at=?,snapshot=?,events=? WHERE id=?', [
        now,
        JSON.stringify(snapshot),
        events(row, snapshot, now),
        row.id,
      ])
      let created = 0
      if (row.auto_sync) {
        const admin = await q.one<Principal>(
          "SELECT id,username,role FROM users WHERE id=? AND role='admin'",
          [row.created_by],
        )
        const bound = await bindings(q, row.id)
        if (admin)
          for (const r of snapshot.resources) {
            if (
              !r.discover ||
              Object.hasOwn(bound, r.key) ||
              created >= 25 ||
              Object.keys(bound).length + created >= 300
            )
              continue
            // An agent never supplies a target URL, access grant, credentials or alert policy.
            const saved = await save(
              admin,
              {
                name: r.name.slice(0, 120),
                provider: 'agent',
                config: { agentId: row.id, resource: r.key },
                group: r.group ?? row.name,
                tags: [r.kind],
                intervalSec: r.intervalSec ?? row.interval_sec,
                retries: 0,
                authorized: true,
              },
              undefined,
              q,
            )
            await audit(q, 'agent:' + row.id, 'monitor.discover', saved.id)
            created++
          }
      }
      return { accepted: true, created, intervalSec: row.interval_sec }
    })
    if (result.created) {
      bus.emit('changed', 'monitors')
      bus.emit('results')
    }
    return result
  })
}
