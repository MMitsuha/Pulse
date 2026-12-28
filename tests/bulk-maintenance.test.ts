import { randomUUID } from 'node:crypto'
import { expect, it, onTestFinished, vi } from 'vitest'
import { fixture, credentials } from './helpers/app'
import { alertFixture } from './helpers/alerts'
import type { Monitor, MonitorSaved, Maintenance, MonitorEvent, AuditEntry } from '../packages/types/src'

const path = '/monitors/bulk'
const def = {
  name: 'Store',
  provider: 'http',
  config: { url: 'https://store.example.test/ready' },
  intervalSec: 3600,
}
async function setup() {
  const f = await fixture()
  onTestFinished(() => f.close())
  await f.setup()
  await f.app.configure('scheduler', { enabled: false })
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  onTestFinished(() => clock.mockRestore())
  const create = async (name: string, windows: Maintenance[] = []) =>
    (await f.api<MonitorSaved>('/monitors', 'POST', { ...def, name, windows })).id
  const read = (id: string) => f.api<Monitor>('/monitors/' + id)
  const window = { title: 'Release', startsAt: now + 60000, endsAt: now + 120000 }
  const add = (ids: string[], entry = window) =>
    f.api(path, 'POST', { ids, action: 'maintenance', window: entry })
  const end = (ids: string[]) => f.api(path, 'POST', { ids, action: 'end-maintenance' })
  return { f, create, read, now, clock, window, add, end, service: f.app.ctx.get('monitors')! }
}

it('appends scheduled windows once and preserves the next check and previous samples across restart', async () => {
  const { f, create, read, service, now, window, add } = await setup()
  const later = { ...window, title: 'Later', startsAt: now + 600000, endsAt: now + 900000 }
  const one = await create('Store', [later]),
    two = await create('Inventory')
  for (const job of await service.claim(2, now))
    await service.finish(job, { ok: true, message: 'OK' }, 1, now)
  expect(await add([one, two, one])).toEqual({ affected: 2 })
  expect(await add([one, two])).toEqual({ affected: 0 })
  expect((await read(one)).windows).toEqual([window, later])
  expect(await service.claim(2, window.startsAt - 1)).toEqual([])
  const audit = await f.api<AuditEntry[]>('/audit')
  expect(audit.filter((e) => e.action === 'monitor.maintenance').map((e) => e.resource)).toEqual(
    expect.arrayContaining([one, two]),
  )
  await f.restart()
  const jobs = f.app.ctx.get('monitors')!
  expect(await jobs.claim(2, window.startsAt)).toEqual([])
  for (const id of [one, two])
    expect(await read(id)).toMatchObject({ status: 'MAINTENANCE', recent: [{ ok: true }] })
  expect(await jobs.claim(2, window.endsAt - 1)).toEqual([])
  expect(await jobs.claim(2, window.endsAt)).toHaveLength(2)
})

it('expands weekly and month-end plans atomically without shifting the original day', async () => {
  const { f, create, read, now } = await setup()
  const id = await create('API')
  const nextYear = new Date(now).getUTCFullYear() + 1
  // Local 00:30 on Jan 31 in UTC+8, not Jan 30 UTC. Feb must not shift March.
  const at = Date.UTC(nextYear, 0, 30, 16, 30)
  const schedule = (ids: string[], frequency: string, count: number) => ({
    action: 'maintenance',
    ids,
    window: { title: 'Deploy', startsAt: at, endsAt: at + 60000 },
    repeat: { frequency, count, offsetMin: 480 },
  })
  const monthly = schedule([id], 'monthly', 3)
  expect(await f.api(path, 'POST', monthly)).toEqual({ affected: 1 })
  expect((await read(id)).windows.map((w) => w.startsAt)).toEqual([
    at,
    Date.UTC(nextYear, 2, -1, 16, 30),
    Date.UTC(nextYear, 2, 30, 16, 30),
  ])
  expect(await f.api(path, 'POST', monthly)).toEqual({ affected: 0 })
  const other = await create('Cache')
  const weekly = schedule([id, other], 'weekly', 50)
  expect((await f.request(path, 'POST', weekly)).status).toBe(409)
  expect((await read(other)).windows).toEqual([])
  await f.api(path, 'POST', schedule([other], 'weekly', 2))
  expect((await read(other)).windows[1]).toMatchObject({
    startsAt: at + 604800000,
    endsAt: at + 604860000,
  })
  for (const bad of [
    schedule([id], 'weekly', 51),
    schedule([id], 'hourly', 3),
    { ...monthly, window: { title: 'Now', durationSec: 900 } },
  ])
    expect((await f.request(path, 'POST', bad)).status).toBe(400)
})

it('invalidates in-flight work and ends overlapping active windows without touching paused or future schedules', async () => {
  const { f, create, read, service, now, clock, window, add, end } = await setup()
  const one = await create('API', [window]),
    two = await create('Worker')
  await f.api(path, 'POST', { ids: [two], action: 'pause' })
  const [job] = await service.claim(1, now)
  const active = { ...window, title: 'Hot fix', startsAt: now, endsAt: now + 30000 }
  expect(await add([one, two], active)).toEqual({ affected: 2 })
  expect((await read(two)).status).toBe('PAUSED')
  expect(await service.finish(job, { ok: false, message: 'Cancelled' }, 1, now + 1)).toBe(false)
  await add([one], { ...active, title: 'Migration', endsAt: now + 48000 })
  expect((await read(one)).status).toBe('MAINTENANCE')
  clock.mockReturnValue(now + 10000)
  expect(await end([one, two])).toEqual({ affected: 2 })
  expect(await end([one, two])).toEqual({ affected: 0 })
  const current = await read(one)
  expect(current).toMatchObject({ status: 'PENDING', failures: 0, recent: [] })
  expect(current.windows.map((w) => w.endsAt)).toEqual([now + 10000, now + 10000, window.endsAt])
  expect((await read(two)).status).toBe('PAUSED')
  expect((await service.claim(2, now + 10000)).map((j) => j.id)).toEqual([one])
  const events = await f.api<MonitorEvent[]>('/events?monitorId=' + one)
  expect(events.filter((e) => e.status === 'MAINTENANCE')).toHaveLength(1)
  expect(events.filter((e) => e.previous === 'MAINTENANCE')).toMatchObject([{ status: 'PENDING' }])
})

it('rejects bad times, unknown monitors and full schedules atomically', async () => {
  const { f, create, read, now, window } = await setup()
  const one = await create('Store')
  const full = await create(
    'At capacity',
    Array.from({ length: 50 }, (_, i) => ({ ...window, title: 'Slot ' + i })),
  )
  const send = async (ids: string[], entry: unknown) =>
    (await f.request(path, 'POST', { ids, action: 'maintenance', window: entry })).status
  expect(await send([one], { ...window, startsAt: now - 200, endsAt: now })).toBe(400)
  expect(await send([one], { ...window, endsAt: window.startsAt })).toBe(400)
  expect(await send([one], { ...window, title: '  ' })).toBe(400)
  expect(await send([one, randomUUID()], window)).toBe(404)
  expect(await send([one, full], window)).toBe(409)
  expect((await read(one)).windows).toEqual([])
  expect((await read(full)).windows).toHaveLength(50)
})

it('uses monitor write permission without exposing or changing existing credentials', async () => {
  const { create, read, f, window, now } = await setup()
  const id = await create('Service')
  const before = await f.app.ctx
    .get('db')!
    .one('SELECT config,authorized_at,authorized_by FROM monitors WHERE id=?', [id])
  const command = { ids: [id], action: 'maintenance', window: { ...window, startsAt: now } }
  const token = async (scope: string) => {
    const { value } = await f.api('/tokens', 'POST', { name: 'calendar', scopes: [scope] })
    return { authorization: 'Bearer ' + value }
  }
  expect((await f.request(path, 'POST', command, await token('read'))).status).toBe(403)
  expect((await f.request(path, 'POST', command, await token('monitors:write'))).status).toBe(200)
  expect((await read(id)).status).toBe('MAINTENANCE')
  expect(
    await f.app.ctx
      .get('db')!
      .one('SELECT config,authorized_at,authorized_by FROM monitors WHERE id=?', [id]),
  ).toEqual(before)
  const viewer = { ...credentials, username: 'reader' }
  await f.api('/users', 'POST', { ...viewer, role: 'viewer' })
  await f.api('/login', 'POST', viewer)
  expect((await f.request(path, 'POST', { ids: [id], action: 'end-maintenance' })).status).toBe(403)
  expect((await read(id)).status).toBe('MAINTENANCE')
})

it('re-evaluates a deferred first alert after early maintenance exit, without waiting for its original end', async () => {
  const a = await alertFixture()
  onTestFinished(() => a.close())
  await a.rule(await a.policy([await a.channel('team')], { groupSec: 10 }))
  const id = await a.monitor('Gateway', {
    windows: [{ title: 'Deploy', startsAt: a.base + 5000, endsAt: a.base + 3600000 }],
  })
  await a.check(a.base, false)
  await a.dispatch(a.base + 10000)
  expect(await a.deliveries()).toMatchObject([{ dueAt: a.base + 3600000 }])
  const clock = vi.spyOn(Date, 'now').mockReturnValue(a.base + 15000)
  onTestFinished(() => clock.mockRestore())
  await a.f.api(path, 'POST', { ids: [id], action: 'end-maintenance' })
  await a.dispatch(a.base + 15000)
  expect(a.received).toEqual([])
  clock.mockRestore()
  await a.check(a.base + 15001, false)
  await a.dispatch(a.base + 15001)
  expect(a.received.map((r) => r.body.title)).toEqual(['🔴 [Critical] Gateway · DOWN'])
})

it('calculates immediate maintenance from server time and rejects invalid durations', async () => {
  const { create, f, read, now } = await setup()
  const id = await create('Clock')
  const body = (durationSec: number) => ({
    ids: [id],
    action: 'maintenance',
    window: { title: 'Release', durationSec },
  })
  for (const value of [0, -10, 1.25, 604801])
    expect((await f.request(path, 'POST', body(value))).status).toBe(400)
  await f.api(path, 'POST', body(900))
  expect(await read(id)).toMatchObject({
    status: 'MAINTENANCE',
    windows: [{ title: 'Release', startsAt: now, endsAt: now + 900000 }],
  })
})

it('does not shorten a pending retry delay when the first post-maintenance check arrives', async () => {
  const a = await alertFixture()
  onTestFinished(() => a.close())
  await a.rule(await a.policy([await a.channel('fail')], { maxAttempts: 3 }))
  const id = await a.monitor('Retry')
  await a.check(a.base, false)
  await a.dispatch(a.base)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(a.base + 100)
  onTestFinished(() => clock.mockRestore())
  await a.f.api(path, 'POST', {
    ids: [id],
    action: 'maintenance',
    window: { title: 'Quick', startsAt: a.base, endsAt: a.base + 20000 },
  })
  clock.mockReturnValue(a.base + 200)
  await a.f.api(path, 'POST', { ids: [id], action: 'end-maintenance' })
  clock.mockRestore()
  await a.check(a.base + 201, false)
  await a.dispatch(a.base + 1999)
  expect(a.received).toHaveLength(1)
  await a.dispatch(a.base + 2000)
  expect(a.received).toHaveLength(2)
  expect(a.received[1].key).toBe(a.received[0].key)
})

it('keeps a concurrently added maintenance window when an older form only changes the name', async () => {
  const { create, read, f, window, add } = await setup()
  const id = await create('Store')
  const first = await read(id)
  await add([id])
  await f.api('/monitors/' + id, 'PUT', {
    ...def,
    name: 'Renamed',
    windows: first.windows,
    expectedWindows: first.windows,
  })
  expect(await read(id)).toMatchObject({ name: 'Renamed', windows: [window] })
})
it('rejects conflicting edits from old forms without undoing newer maintenance', async () => {
  const { create, read, f, window, add } = await setup()
  const id = await create('Store')
  await add([id])
  const result = await f.request('/monitors/' + id, 'PUT', {
    ...def,
    name: 'Changed',
    windows: [{ ...window, title: 'Other' }],
    expectedWindows: [],
  })
  expect(result.status).toBe(409)
  expect(await result.json()).toMatchObject({ error: 'maintenance_conflict' })
  expect(await read(id)).toMatchObject({ name: 'Store', windows: [window] })
})
it('lets clients without expectedWindows replace and clear the calendar', async () => {
  const { create, read, f, window } = await setup()
  const id = await create('Store', [window])
  const replacement = { ...window, title: 'Rescheduled' }
  await f.api('/monitors/' + id, 'PUT', { ...def, windows: [replacement] })
  expect((await read(id)).windows).toEqual([replacement])
  await f.api('/monitors/' + id, 'PUT', { ...def, windows: [] })
  expect((await read(id)).windows).toEqual([])
})
it('records the start when ending a scheduled window before the scheduler catches up', async () => {
  const { create, read, f, clock, window, end, service, now } = await setup()
  const id = await create('Store', [window])
  const [job] = await service.claim(1, now)
  await service.finish(job, { ok: true, message: 'Healthy' }, 1, now)
  clock.mockReturnValue(window.startsAt + 1000)
  await end([id])
  expect((await read(id)).status).toBe('PENDING')
  const events = await f.api<MonitorEvent[]>('/events?monitorId=' + id)
  expect(events.slice(0, 2)).toMatchObject([
    { previous: 'MAINTENANCE', status: 'PENDING', at: window.startsAt + 1000 },
    { previous: 'UP', status: 'MAINTENANCE', at: window.startsAt },
  ])
})
it('leaves a check alone when a new window starts beyond the current lease', async () => {
  const { create, service, window, now, add, read } = await setup()
  const id = await create('API')
  const [job] = await service.claim(1, now)
  const remote = { ...window, startsAt: now + 1200000, endsAt: now + 1300000 }
  await add([id], remote)
  expect(await service.finish(job, { ok: true, message: 'OK' }, 1, now + 1)).toBe(true)
  expect(await read(id)).toMatchObject({ windows: [remote], status: 'UP' })
  expect(await service.claim(1, remote.startsAt)).toEqual([])
  expect((await read(id)).status).toBe('MAINTENANCE')
})

it('preserves the new maintenance boundary when a long-lived lease is released', async () => {
  const { create, service, window, now, add, read } = await setup()
  const id = await create('Releasing')
  const [job] = await service.claim(1, now)
  const future = { ...window, startsAt: now + 600000, endsAt: now + 900000 }
  await add([id], future)
  await service.release(job, now + 1800000)
  expect(await service.claim(1, future.startsAt - 1)).toEqual([])
  expect(await service.claim(1, future.startsAt)).toEqual([])
  expect((await read(id)).status).toBe('MAINTENANCE')
})
