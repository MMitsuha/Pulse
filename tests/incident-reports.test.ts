import { expect, it, onTestFinished } from 'vitest'
import type { Query } from '../packages/sdk/src'
import type { Incident, MonitorSaved } from '../packages/types/src'
import { applyEvent } from '../plugins/incident/store'
import { credentials, fixture } from './helpers/app'

interface Report {
  markdown: string
  generatedAt: number
  durationMs: number
  truncated: { samples: boolean; deliveries: boolean; notes: boolean }
}

async function setup() {
  const f = await fixture()
  onTestFinished(() => f.close())
  await f.setup()
  await f.app.configure('scheduler', { enabled: false })
  await f.app.configure('dispatcher', { enabled: false })
  const { id: monitorId } = await f.api<MonitorSaved>('/monitors', 'POST', {
    name: 'Orders | **edge**',
    provider: 'heartbeat',
    tags: ['private-tag'],
  })
  const db = f.app.ctx.get('db')!
  const start = Date.now() - 3_700_000
  const id = await db.tx((q) =>
    applyEvent(q, {
      monitorId,
      previous: 'UP',
      status: 'DOWN',
      severity: 'Critical',
      at: start,
      failures: 3,
      message: 'Check timed out',
    }),
  )
  const path = '/incidents/' + id
  return { f, db, monitorId, start, id: id!, path, report: path + '/report' }
}

function sample(q: Query, monitor: string, at: number, name: string, ok = 0, state = 'DOWN') {
  return q.run(
    `INSERT INTO monitor_results(id,monitor_id,at,status,ok,latency_ms,message,code,attempts)
     VALUES(?,?,?,?,?,123,?,503,2)`,
    [name, monitor, at, state, ok, name],
  )
}

async function delivery(q: Query, monitor: string, incident: string, at: number, name: string) {
  const payload = JSON.stringify([
    { source: { incidentId: incident }, message: { title: 'private-title', body: 'private-body' } },
    { source: { incidentId: 'other' }, message: { title: 'other-title', body: 'other-body' } },
  ])
  await q.run(
    `INSERT INTO deliveries(id,dedup_key,channel_id,channel_name,kind,status,payload,attempts,max_attempts,created_at,due_at,sent_at,error)
     VALUES(?,?,'channel',?,'recovery','sent',?,2,3,?,?,?,'private-error')`,
    [name, name, name, payload, at, at, at + 500],
  )
  await q.run(
    `INSERT INTO delivery_sources(delivery_id,incident_id,monitor_id,rule_id) VALUES(?,?,?,'rule')`,
    [name, incident, monitor],
  )
}

it('uses one export time for an open incident and freezes duration at manual resolution', async () => {
  const { f, start, path, report } = await setup()
  const open = await f.api<Report>(report)
  expect(open.durationMs).toBe(open.generatedAt - start)
  expect(open.markdown).toContain('故障复盘报告')
  expect(open.markdown).toContain(new Date(open.generatedAt).toISOString())
  expect(open.markdown).toContain('处理中')
  expect(open.markdown).toContain('尚未结束')
  expect(open.markdown).toContain('Check timed out')
  expect(open.markdown).toContain('连续异常次数 | 3')
  expect(open.markdown).toContain('暂无')
  await f.api(path + '/acknowledge', 'POST', {})
  const ack = await f.api<Report>(report + '?lang=en')
  expect(ack.markdown).toContain('Acknowledged by | admin')
  expect(ack.durationMs).toBe(ack.generatedAt - start)
  await f.api(path + '/resolve', 'POST', {})
  const resolved = await f.api<Incident>(path)
  await f.api(path + '/notes', 'POST', { text: 'Rollback verified' })
  const closed = await f.api<Report>(report + '?lang=en')
  expect(closed.durationMs).toBe(resolved.endedAt! - start)
  for (const time of [start, resolved.acknowledgedAt!, resolved.endedAt!])
    expect(closed.markdown).toContain(new Date(time).toISOString())
  expect(closed.markdown).toContain('Manual')
  expect(closed.markdown).toContain('Resolved by | admin')
  expect(closed.markdown).toContain('Rollback verified')
  expect(closed.truncated).toEqual({ samples: false, deliveries: false, notes: false })
  expect(await f.api(path)).toMatchObject({ updatedAt: resolved.updatedAt, endedAt: resolved.endedAt })
})

it('reports retained anomalies in the incident window and only metadata for linked deliveries, including late recovery', async () => {
  const { f, db, monitorId, id, report, start } = await setup()
  const end = start + 3_661_000
  const other = await f.api<MonitorSaved>('/monitors', 'POST', { name: 'Other', provider: 'heartbeat' })
  await db.tx(async (q) => {
    await applyEvent(q, {
      monitorId,
      previous: 'DOWN',
      status: 'UP',
      severity: 'Critical',
      at: end,
      failures: 0,
      message: 'Recovered',
    })
    await sample(q, monitorId, start - 1, 'before-window')
    await sample(q, monitorId, start, 'timeout-first')
    await sample(q, monitorId, start + 1, 'slow-second', 1, 'DEGRADED')
    await sample(q, monitorId, start + 2, 'passed-check', 1, 'UP')
    await sample(q, other.id, start + 3, 'other-monitor')
    await sample(q, monitorId, end, 'next-window')
    await delivery(q, monitorId, id, end + 100, 'Team | chat')
    await q.run(
      "INSERT INTO delivery_sources(delivery_id,incident_id,monitor_id,rule_id) VALUES('Team | chat','other',?,'other-rule')",
      [other.id],
    )
    await delivery(q, monitorId, 'unrelated', start, 'unrelated-channel')
  })
  const response = await f.api<Report>(report + '?lang=en')
  const { markdown } = response
  expect(markdown).toContain('1h 1m 1s')
  expect(markdown).toContain('Resolved by | system')
  expect(markdown).toContain('Recovered')
  expect(markdown).toMatch(/Failed.*123.*2.*503.*timeout-first/)
  expect(markdown).toMatch(/Degraded.*slow-second/)
  expect(markdown).toContain(new Date(end + 600).toISOString())
  expect(markdown).toMatch(/Team .*chat.*Recovery.*Sent.*2 \/ 3/)
  expect(JSON.stringify(response)).not.toMatch(
    /before-window|passed-check|next-window|other-|private-|unrelated/,
  )
})

it('escapes Markdown and HTML in names, notes and sample messages and removes common credentials', async () => {
  const { f, db, monitorId, start, path, report } = await setup()
  await f.api(path + '/notes', 'POST', {
    text: '已处理 | [open](javascript:alert(1))\r\n# injected\n```\n<img src=x>\u202e\nAuthorization: Bearer hiddenABC',
  })
  await sample(db, monitorId, start, 'probe <script> https://host/api/push/hiddenXYZ')
  await f.api(path + '/notes', 'POST', {
    text: 'Basic plan restored\naccess_token=hidden123\nclient_secret: hidden456\n密码：hidden789',
  })
  const { markdown } = await f.api<Report>(report)
  expect(markdown).toContain('Basic plan restored')
  expect(markdown).toContain('已处理')
  expect(markdown).toContain('Orders')
  expect(markdown).toContain('probe')
  expect(markdown).not.toMatch(
    /Orders \||已处理 \||\*\*edge\*\*|\[open\]\(|^# injected|```|<img|<script|\u202e|hidden/m,
  )
})

it('requires read access, including for tokens, and validates locale and missing incidents', async () => {
  const { f, path, report } = await setup()
  expect((await fetch(f.base + '/api' + report)).status).toBe(401)
  expect((await f.request('/incidents/missing/report')).status).toBe(404)
  expect((await f.request(report + '?lang=invalid')).status).toBe(400)
  await f.api(path + '/notes', 'POST', { text: 'Internal handover' })
  for (const scope of ['read', 'incidents:write']) {
    const { value } = await f.api('/tokens', 'POST', { name: 'test', scopes: [scope] })
    const res = await f.request(report, 'GET', undefined, { authorization: 'Bearer ' + value })
    expect(res.status).toBe(scope === 'read' ? 200 : 403)
    if (res.ok) expect(await res.text()).toContain('Internal handover')
  }
  const user = { ...credentials, username: 'observer' }
  await f.api('/users', 'POST', { ...user, role: 'viewer' })
  await f.api('/login', 'POST', user)
  expect((await f.api<Report>(report)).markdown).toContain('Internal handover')
})

it('limits each section independently, marks omissions and breaks timestamp ties by ID', async () => {
  const { f, db, monitorId, start, id, report } = await setup()
  await db.tx(async (q) => {
    for (let n = 1; n <= 201; n++) {
      const key = String(n).padStart(3, '0')
      await sample(q, monitorId, start, 'sample-' + key)
      if (n > 1) await delivery(q, monitorId, id, start, 'channel-' + key)
      if (n <= 101)
        await q.run(
          `INSERT INTO incident_history(id,incident_id,at,kind,detail,author) VALUES(?,?,?,'note',?,'alice')`,
          [key, id, start, 'note-' + key],
        )
    }
  })
  const first = await f.api<Report>(report + '?lang=en')
  expect(first.truncated).toEqual({ samples: true, deliveries: false, notes: true })
  expect(first.markdown.match(/truncated/gi)).toHaveLength(2)
  expect(first.markdown).not.toMatch(/sample-001|note-001/)
  expect(first.markdown).toMatch(/sample-002[\s\S]+sample-201/)
  expect(first.markdown).toMatch(/note-002[\s\S]+note-101/)
  expect(first.markdown).toContain('alice')
  await delivery(db, monitorId, id, start, 'channel-202')
  const next = await f.api<Report>(report)
  expect(next.truncated.deliveries).toBe(true)
  expect(next.markdown.match(/截断/g)).toHaveLength(3)
  expect(next.markdown).not.toContain('channel-002')
  expect(next.markdown).toMatch(/channel-003[\s\S]+channel-202/)
})
