import { randomUUID } from 'node:crypto'
import { it, expect, onTestFinished } from 'vitest'
import type { Incident, Delivery, Sample, MonitorSaved } from '../packages/types/src'
import { fixture, credentials } from './helpers/app'

async function testApp() {
  const f = await fixture()
  onTestFinished(() => f.close())
  await f.setup()
  await f.app.configure('scheduler', { enabled: false })
  await f.app.configure('dispatcher', { enabled: false })
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
    name: 'Web_100%',
    provider: 'heartbeat',
  })
  return { f, id, db: f.app.ctx.get('db')! }
}

it('filters retained samples before limiting and paginates equal timestamps with concurrent inserts', async () => {
  const { f, id, db } = await testApp()
  const at = Date.now() - 2000
  const path = '/monitors/' + id + '/results?'
  const sample = (key: string, time: number, ok: number, status: string, attempts: number) =>
    db.run(
      "INSERT INTO monitor_results(id,monitor_id,at,status,ok,latency_ms,message,attempts) VALUES(?,?,?,?,?,12,'ready',?)",
      [key, id, time, status, ok, attempts],
    )
  await sample('01', at - 86400000, 0, 'DOWN', 1)
  await sample('02', at, 0, 'PENDING', 1)
  await sample('03', at, 0, 'DOWN', 2)
  await sample('04', at, 1, 'DEGRADED', 1)
  await sample('05', at + 1, 1, 'UP', 2)
  const first = await f.api<Sample[]>(path + 'limit=1&outcome=failed')
  expect(first.map((s) => s.id)).toEqual(['03'])
  await sample('06', at + 2, 0, 'DOWN', 1)
  const next = await f.api<Sample[]>(path + 'outcome=failed&before=' + at + ':03')
  expect(next.map((s) => s.id)).toEqual(['02', '01'])
  const ids = async (params: string) => (await f.api<Sample[]>(path + params)).map((s) => s.id)
  expect(await ids('range=24h&outcome=failed')).toEqual(['06', '03', '02'])
  expect(await ids('from=' + at + '&to=' + (at + 1))).toEqual(['04', '03', '02'])
  expect(await ids('outcome=passed')).toEqual(['05'])
  expect(await ids('outcome=degraded')).toEqual(['04'])
  expect(await ids('outcome=retried')).toEqual(['05', '03'])
  for (const query of [
    'before=bad',
    'before=12:',
    'from=20&to=10',
    'from=-1',
    'range=5m',
    'outcome=invalid',
    'limit=2001',
    'range=1h&from=10',
  ]) {
    expect((await f.request(path + query)).status, query).toBe(400)
  }
})

it('keeps old unresolved incidents searchable and counts matches across the entire history', async () => {
  const { f, id, db } = await testApp()
  const now = Date.now()
  await db.tx(async (q) => {
    for (let i = 0; i < 204; i++)
      await q.run(
        `INSERT INTO incidents(id,monitor_id,status,severity,started_at,updated_at,ended_at,failures,message,last_status)
   VALUES(?,?,?,?,?,?,?,1,'timeout','DOWN')`,
        [
          String(i).padStart(3, '0'),
          id,
          i ? 'resolved' : 'open',
          i ? 'Warning' : 'Critical',
          now + i,
          now + i,
          i ? now + i : null,
        ],
      )
  })
  const results = await f.api<Incident[]>('/incidents?status=open&severity=Critical&q=WEB_100%25')
  expect(results.map((i) => i.id)).toEqual(['000'])
  expect(await f.api('/incidents/counts')).toEqual({ open: 1, acknowledged: 0, resolved: 203 })
  expect(await f.api('/incidents/counts?status=open&limit=1&before=' + now + ':000')).toEqual({
    open: 1,
    acknowledged: 0,
    resolved: 203,
  })
  expect(await f.api('/incidents/counts?severity=Warning')).toEqual({
    open: 0,
    acknowledged: 0,
    resolved: 203,
  })
  expect(await f.api('/incidents?q=web_10_')).toEqual([])
  expect(
    (await f.api<Incident[]>('/incidents?limit=2&before=' + (now + 5) + ':005')).map((i) => i.id),
  ).toEqual(['004', '003'])
  expect((await f.request('/incidents?severity=invalid')).status).toBe(400)
})

it('stores signed internal notes on open and resolved incidents without publishing them or scheduling alerts', async () => {
  const { f, id, db } = await testApp()
  const incident = randomUUID()
  const at = Date.now()
  await db.run(
    `INSERT INTO incidents(id,monitor_id,status,severity,started_at,updated_at,failures,message,last_status)
 VALUES(?,?,'open','Critical',?,?,1,'timeout','DOWN')`,
    [incident, id, at, at],
  )
  await f.api('/status-pages', 'POST', {
    title: 'Store',
    slug: 'store',
    published: true,
    services: [{ monitorId: id, name: 'Store', group: 'Apps' }],
  })
  const path = '/incidents/' + incident
  const text = 'Investigating queue pressure\nNext check in 5 minutes'
  const entry = await f.api(path + '/notes', 'POST', { text, author: 'ignored' })
  expect(entry).toMatchObject({ kind: 'note', detail: text, author: 'admin' })
  expect(await f.api(path)).toMatchObject({
    status: 'open',
    history: [{ kind: 'note', detail: text, author: 'admin' }],
  })
  expect(await db.all('SELECT incident_id FROM alert_work')).toEqual([])
  expect(JSON.stringify(await f.api('/public/status/store'))).not.toContain(text.split('\n')[0])
  expect(JSON.stringify(await f.api('/audit'))).not.toContain(text.split('\n')[0])
  await f.api(path + '/resolve', 'POST', {})
  await f.api(path + '/notes', 'POST', { text: 'Retrospective' })
  await f.restart()
  expect(await f.api(path)).toMatchObject({
    status: 'resolved',
    history: expect.arrayContaining([
      expect.objectContaining({ detail: 'Retrospective', author: 'admin' }),
    ]),
  })
  for (const bad of ['', '   ', 'x'.repeat(2001), 'broken\0value'])
    expect((await f.request(path + '/notes', 'POST', { text: bad })).status).toBe(400)
  expect((await f.request('/incidents/unknown/notes', 'POST', { text })).status).toBe(404)
  const guest = { ...credentials, username: 'viewer' }
  await f.api('/users', 'POST', { ...guest, role: 'viewer' })
  await f.api('/login', 'POST', guest)
  expect((await f.request(path + '/notes', 'POST', { text })).status).toBe(403)
})

it('combines delivery filters before pagination and keeps records readable after an associated channel is deleted', async () => {
  const { f, db } = await testApp()
  const channel = randomUUID(),
    other = randomUUID()
  const now = Date.now() - 1000
  const payload = JSON.stringify([
    { kind: 'test', message: { title: 'Example', body: 'Text', severity: 'Info', format: 'text' } },
  ])
  await db.tx(async (q) => {
    for (let n = 0; n < 205; n++)
      await q.run(
        `INSERT INTO deliveries (id,dedup_key,channel_id,channel_name,kind,status,payload,attempts,max_attempts,created_at,due_at)
    VALUES(?,?,?,'Test',?,?,?,1,1,?,?)`,
        [
          String(n).padStart(3, '0'),
          'test-' + n,
          n < 2 ? channel : other,
          n === 1 ? 'manual' : 'test',
          n < 3 ? 'failed' : 'sent',
          payload,
          now,
          now,
        ],
      )
  })
  const ids = async (query: string) => (await f.api<Delivery[]>('/deliveries?' + query)).map((d) => d.id)
  expect(await ids('status=failed&limit=2')).toEqual(['002', '001'])
  expect(await ids('status=failed&before=' + now + ':001')).toEqual(['000'])
  expect(await ids('channelId=' + channel + '&kind=test')).toEqual(['000'])
  expect(await ids('kind=manual')).toEqual(['001'])
  expect((await f.request('/deliveries?kind=unknown')).status).toBe(400)
  expect((await f.request('/deliveries/missing')).status).toBe(404)
  expect(await f.api('/deliveries/001')).toMatchObject({
    channelId: channel,
    body: 'Text',
    title: 'Example',
  })
  const { value } = await f.api('/tokens', 'POST', { name: 'reports', scopes: ['read'] })
  const bearer = { authorization: 'Bearer ' + value }
  expect(await f.api('/deliveries/001', 'GET', undefined, bearer)).toMatchObject({
    body: '',
    title: 'Example',
  })
  await f.api('/users', 'POST', { ...credentials, username: 'observer', role: 'viewer' })
  await f.api('/login', 'POST', { ...credentials, username: 'observer' })
  expect(await f.api('/deliveries/001')).toMatchObject({ body: '', title: 'Example' })
})
