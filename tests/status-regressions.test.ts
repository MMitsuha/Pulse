import { randomUUID } from 'node:crypto'
import { expect, it, onTestFinished } from 'vitest'
import type { MonitorSaved, PublicStatusPage, StatusPage } from '../packages/types/src'
import { encrypt } from '../plugins/backup/archive'
import { snapshot } from '../plugins/status-page/snapshot'
import { fixture } from './helpers/app'

async function instance() {
  const f = await fixture()
  onTestFinished(() => f.close())
  await f.setup()
  return f
}

const page = { slug: 'store', title: 'Store', published: true }
const passphrase = 'status page test backup'
const restore = { passphrase, confirm: true, authorized: true }

it('uses the same UTC midnight boundary for daily uptime and incidents overlapping the last 30 days', async () => {
  const f = await instance()
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
    name: 'Worker',
    provider: 'heartbeat',
  })
  const saved = await f.api<StatusPage>('/status-pages', 'POST', {
    ...page,
    services: [{ monitorId: id, group: 'Orders', name: 'Checkout' }],
  })
  const db = f.app.ctx.get('db')!
  const metrics = f.app.ctx.get('metrics')!
  const start = Date.UTC(2026, 11, 3)
  const today = Date.UTC(2027, 0, 1)
  await db.tx(async (q) => {
    for (const at of [start - 1, start, today - 1, today, today, Date.UTC(2027, 0, 2)])
      await metrics.record(q, id, at, { ok: at === today, message: '' })
    for (const [from, to] of [
      [start - 2, start],
      [start, start + 1],
    ]) {
      await q.run(
        `INSERT INTO incidents(id,monitor_id,status,severity,started_at,updated_at,ended_at,failures,message,last_status)
         VALUES(?,?,'resolved','Warning',?,?,?,1,'','UP')`,
        [randomUUID(), id, from, to, to],
      )
    }
  })
  const result = await snapshot(db, saved, today)
  const service = result.groups[0].services[0]
  expect(service.history).toHaveLength(30)
  expect(service.history.filter((p) => p.uptime !== null)).toEqual([
    { at: start, uptime: 0 },
    { at: Date.UTC(2026, 11, 31), uptime: 0 },
    { at: today, uptime: 100 },
  ])
  expect(service.uptime).toBe(50)
  expect(service.incidents).toEqual([{ startsAt: start, endsAt: start + 1 }])
})

it.each(['New\0title', 'New\ud83d'])(
  'rejects title %j without changing the published page',
  async (title) => {
    const f = await instance()
    const saved = await f.api<StatusPage>('/status-pages', 'POST', page)
    const response = await f.request('/status-pages/' + saved.id, 'PUT', { ...saved, title })
    expect((await f.api<PublicStatusPage>('/public/status/store')).title).toBe('Store')
    expect(await f.api('/status-pages')).toEqual([saved])
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error: 'invalid_input', field: 'title' })
  },
)

it('rejects an unrepresentable page title before restoring other configuration', async () => {
  const f = await instance()
  const backup = await encrypt(
    {
      monitors: [{ id: randomUUID(), name: 'Source', provider: 'heartbeat' }],
      channels: [],
      policies: [],
      rules: [],
      plugins: [],
      templates: [],
      pages: [{ ...page, id: randomUUID(), title: '\0Store' }],
    },
    passphrase,
  )
  const result = await f.request('/backup/restore', 'POST', { ...restore, backup })
  expect(result.status).toBe(400)
  expect(await result.json()).toEqual({ error: 'invalid_backup' })
  expect(await f.api('/status-pages')).toEqual([])
  expect(await f.api('/monitors')).toEqual([])
})

it('round-trips published aliases, service order and announcements while keeping drafts private', async () => {
  const source = await instance()
  const add = (name: string) =>
    source.api<MonitorSaved>('/monitors', 'POST', { name, provider: 'heartbeat' })
  const a = await add('Origin')
  const b = await add('Queue')
  const published = await source.api<StatusPage>('/status-pages', 'POST', {
    ...page,
    title: '商店 🟢',
    services: [
      { monitorId: b.id, group: 'Online', name: 'Deliveries' },
      { monitorId: a.id, group: 'Online', name: 'Orders' },
    ],
    notices: [{ kind: 'incident', title: 'Delays', startsAt: 1, endsAt: 2 }],
  })
  await source.api('/status-pages', 'POST', {
    slug: 'draft',
    title: 'Draft',
    services: [{ monitorId: a.id, group: 'Draft', name: 'Preview' }],
  })
  await source.api('/monitors/' + a.id, 'PUT', {
    name: 'Renamed',
    provider: 'heartbeat',
    group: 'Private',
  })
  const backup = await source.api('/backup/export', 'POST', { passphrase })
  const target = await instance()
  expect(await target.api('/backup/restore', 'POST', { ...restore, backup })).toMatchObject({
    pages: 2,
    monitors: 2,
  })
  await target.restart()
  expect((await target.request('/public/status/draft')).status).toBe(404)
  const restored = await target.api<PublicStatusPage>('/public/status/store')
  expect(restored).toMatchObject({
    title: '商店 🟢',
    notices: [{ kind: 'incident', title: 'Delays', body: '', startsAt: 1, endsAt: 2 }],
    groups: [
      {
        name: 'Online',
        services: [
          { name: 'Deliveries', status: 'PAUSED', uptime: null },
          { name: 'Orders', status: 'PAUSED', uptime: null },
        ],
      },
    ],
  })
  const saved = (await target.api<StatusPage[]>('/status-pages')).find((p) => p.id === published.id)
  expect(saved).toEqual({ ...published, updatedAt: expect.any(Number) })
})
