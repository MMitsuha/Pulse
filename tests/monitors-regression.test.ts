import { expect, it, onTestFinished, vi } from 'vitest'
import { Context } from 'cordis'
import type { ApiRequest, Handler } from '../packages/sdk/src'
import type { Monitor, MonitorEvent, MonitorSaved } from '../packages/types/src'
import { readMonitors } from '../plugins/monitors/records'
import { execute } from '../plugins/scheduler/check'
import { statisticsPlugin } from '../plugins/statistics'
import { ratios } from '../plugins/statistics/window'
import { fixture } from './helpers/app'
import { input, provider } from './providers/monitors'

const heartbeat = {
  name: 'Backup',
  provider: 'heartbeat',
  intervalSec: 5,
  failureThreshold: 2,
  retries: 0,
}
const missed = { ok: false, message: 'Heartbeat overdue' }
const probe = { ...heartbeat, provider: 'http', config: { url: 'https://fixture.test/health' } }

async function manualScheduler() {
  const f = await fixture()
  onTestFinished(() => f.close())
  await f.setup()
  await f.app.configure('scheduler', { enabled: false })
  return f
}

function freezeTime() {
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  onTestFinished(() => clock.mockRestore())
  return { now, clock }
}

it('breaks a failure streak when a restart skips an entire maintenance window', async () => {
  const f = await manualScheduler()
  const now = Date.now() + 60_000
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
    ...heartbeat,
    windows: [
      { title: 'Database', startsAt: now + 100, endsAt: now + 300 },
      { title: 'Cache', startsAt: now + 200, endsAt: now + 400 },
    ],
  })
  const service = f.app.ctx.get('monitors')!
  const [first] = await service.claim(1, now)
  await service.finish(first, missed, 1, now)
  await f.restart()
  const restarted = f.app.ctx.get('monitors')!
  const [second] = await restarted.claim(1, now + 400)
  await restarted.finish(second, missed, 1, now + 400)
  expect(await f.api<Monitor>('/monitors/' + id)).toMatchObject({
    status: 'PENDING',
    failures: 1,
    recent: [{ ok: false }, { ok: false }],
  })
  const events = await f.api<MonitorEvent[]>('/events?monitorId=' + id)
  expect(events.filter((e) => e.status === 'MAINTENANCE')).toMatchObject([{ at: now + 100 }])
  expect(events.filter((e) => e.previous === 'MAINTENANCE')).toMatchObject([
    { at: now + 400, status: 'PENDING' },
  ])
  await f.app.ctx.get('incidents')!.drain()
  expect(await f.api('/incidents')).toEqual([])
})

it.each(['keep', 'remove'])(
  'accounts for elapsed maintenance before saving a calendar edit (%s past window)',
  async (past) => {
    const f = await manualScheduler()
    const { now, clock } = freezeTime()
    const elapsed = { title: 'Deploy', startsAt: now + 1000, endsAt: now + 2000 }
    const future = { title: 'Patch', startsAt: now + 4000, endsAt: now + 5000 }
    const { id } = await f.api<MonitorSaved>('/monitors', 'POST', { ...probe, windows: [elapsed] })
    const jobs = f.app.ctx.get('monitors')!
    const [before] = await jobs.claim(1, now)
    await jobs.finish(before, { ok: false, message: 'Before deploy' }, 1, now)
    clock.mockReturnValue(now + 3000)
    await f.api('/monitors/' + id, 'PUT', {
      ...probe,
      expectedWindows: [elapsed],
      windows: past === 'keep' ? [elapsed, future] : [future],
    })
    const [after] = await jobs.claim(1, Date.now())
    await jobs.finish(after, { ok: false, message: 'After deploy' }, 1, Date.now())
    expect(await f.api('/monitors/' + id)).toMatchObject({ status: 'PENDING', failures: 1 })
    await f.app.ctx.get('incidents')!.drain()
    expect(await f.api('/incidents')).toEqual([])
    const events = await f.api<MonitorEvent[]>('/events?monitorId=' + id)
    expect(events.filter((e) => e.status === 'MAINTENANCE')).toMatchObject([{ at: now + 1000 }])
    expect(events.filter((e) => e.previous === 'MAINTENANCE')).toMatchObject([{ at: now + 2000 }])
    expect(await jobs.claim(1, future.startsAt)).toEqual([])
    expect(await f.api('/monitors/' + id)).toMatchObject({ status: 'MAINTENANCE' })
  },
)

it('clears the last probe message on scheduled maintenance without losing the sample', async () => {
  const f = await manualScheduler()
  const { now } = freezeTime()
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
    ...probe,
    windows: [{ title: 'Deploy', startsAt: now + 1000, endsAt: now + 2000 }],
  })
  const jobs = f.app.ctx.get('monitors')!
  const [job] = await jobs.claim(1, now)
  await jobs.finish(job, { ok: false, message: 'Connection refused' }, 1, now)
  expect(await jobs.claim(1, now + 1000)).toEqual([])
  expect(await f.api('/monitors/' + id)).toMatchObject({
    status: 'MAINTENANCE',
    message: null,
    failures: 0,
    checkedAt: now,
  })
  expect(await f.api('/monitors/' + id + '/results')).toMatchObject([{ message: 'Connection refused' }])
})

it('keeps an in-flight probe and its next deadline when clearing only past maintenance', async () => {
  const f = await manualScheduler()
  const { now } = freezeTime()
  const expired = { title: 'Past', startsAt: now - 2000, endsAt: now - 1000 }
  const future = { title: 'Next', startsAt: now + 4000, endsAt: now + 5000 }
  const windows = [expired, future]
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', { ...probe, windows })
  const jobs = f.app.ctx.get('monitors')!
  const [job] = await jobs.claim(1, now)
  await f.api('/monitors/' + id, 'PUT', { ...probe, windows: [future], expectedWindows: windows })
  expect(await jobs.finish(job, { ok: true, message: 'OK' }, 1, now + 1)).toBe(true)
  expect(await f.api('/monitors/' + id)).toMatchObject({ status: 'UP', windows: [future] })
  expect(await jobs.claim(1, future.startsAt - 1)).toEqual([])
  expect(await jobs.claim(1, future.startsAt)).toEqual([])
  expect(await f.api('/monitors/' + id)).toMatchObject({ status: 'MAINTENANCE' })
})

it('journals distinct windows once even if a reclaimed lease spans both of them', async () => {
  const f = await manualScheduler()
  const now = Date.now() + 60_000
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
    ...heartbeat,
    windows: [
      { title: 'First', startsAt: now + 100, endsAt: now + 200 },
      { title: 'Next', startsAt: now + 300, endsAt: now + 400 },
    ],
  })
  const service = f.app.ctx.get('monitors')!
  const [abandoned] = await service.claim(1, now)
  const [reclaimed] = await service.claim(1, now + 30_000)
  const [fresh] = await service.claim(1, now + 60_000)
  for (const stale of [abandoned, reclaimed])
    expect(await service.finish(stale, missed, 1, now + 60_000)).toBe(false)
  expect(await service.finish(fresh, missed, 1, now + 60_000)).toBe(true)
  const events = await f.api<MonitorEvent[]>('/events?monitorId=' + id)
  expect(events.filter((e) => e.status === 'MAINTENANCE').map((e) => e.at)).toEqual([
    now + 300,
    now + 100,
  ])
  expect(await f.api('/monitors/' + id + '/results')).toHaveLength(1)
})

it('ends hourly and daily statistics at the requested instant, including the exact boundary', async () => {
  const f = await manualScheduler()
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', probe)
  const ctx = f.app.ctx
  const service = ctx.get('monitors')!
  const metrics = ctx.get('metrics')!
  const midnight = Math.ceil((Date.now() + 60_000) / 86_400_000) * 86_400_000
  for (const [at, ok, latencyMs] of [
    [midnight - 5000, false, 20],
    [midnight, true, 10],
    [midnight + 5000, false, 900],
  ] as const) {
    const [job] = await service.claim(1, at)
    await service.finish(job, { ok, latencyMs, message: 'Fixture' }, 1, at)
  }
  for (const range of ['24h', '7d', '30d', '90d'] as const) {
    const history = await metrics.history(range, id, midnight)
    expect(history).toMatchObject({ samples: 2, uptime: 50, latencyMs: 15 })
    expect(history.points.at(-1)).toEqual({
      at: midnight,
      samples: 1,
      uptime: 100,
      latencyMs: 10,
      maxMs: 10,
    })
    expect((await metrics.history(range, undefined, midnight + 4999)).samples).toBe(2)
    expect((await metrics.history(range, undefined, midnight + 5000)).samples).toBe(3)
  }
  expect((await ratios(ctx.get('db')!, midnight, id)).get(id)).toBe(50)
  expect((await ratios(ctx.get('db')!, midnight)).get(id)).toBe(50)
})

it('returns an overdue first heartbeat to pending when the edited interval restores the wait', async () => {
  const f = await manualScheduler()
  const { now, clock } = freezeTime()
  const initial = { ...heartbeat, failureThreshold: 1 }
  const { id, pushKey } = await f.api<MonitorSaved>('/monitors', 'POST', initial)
  const path = '/monitors/' + id
  clock.mockReturnValue(now + 5001)
  const service = f.app.ctx.get('monitors')!
  const [job] = await service.claim(1, Date.now())
  await service.finish(job, missed, 1, Date.now())
  expect((await f.api<Monitor>(path)).status).toBe('DOWN')
  await f.api(path, 'PUT', { ...initial, intervalSec: 60 })
  await f.app.configure('scheduler', { enabled: true })
  await vi.waitFor(async () => {
    const row = await f.app.ctx.get('db')!.one('SELECT due_at FROM monitors WHERE id=?', [id])
    expect(row).toEqual({ due_at: now + 60_001 })
  })
  expect(await f.api<Monitor>(path)).toMatchObject({
    status: 'PENDING',
    failures: 0,
    heartbeatAt: null,
    recent: [{ ok: false }],
  })
  await f.api('/push/' + pushKey, 'POST')
  await vi.waitFor(async () => expect((await f.api<Monitor>(path)).status).toBe('UP'))
  expect(await f.api(path + '/results')).toHaveLength(2)
})

it('records the actual transition time when a provider becomes unavailable', async () => {
  const f = await manualScheduler()
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', probe)
  const service = f.app.ctx.get('monitors')!
  const now = Date.now()
  const [job] = await service.claim(1, now)
  await service.finish(job, { ok: true, message: 'OK' }, 1, now)
  await f.app.configure('monitor-http', { enabled: false })
  expect(await service.claim(1, now + 1000)).toEqual([])
  expect(await service.claim(1, now + 6000)).toEqual([])
  expect(await f.api<Monitor>('/monitors/' + id)).toMatchObject({
    status: 'PENDING',
    changedAt: now + 1000,
    recent: [{ ok: true }],
  })
  const events = await f.api<MonitorEvent[]>('/events?monitorId=' + id)
  expect(events.filter((e) => e.previous === 'UP')).toMatchObject([
    { status: 'PENDING', at: now + 1000 },
  ])
})

it('reads the status, recent samples and uptime from the same commit', async () => {
  const f = await manualScheduler()
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', probe)
  const ctx = f.app.ctx
  const service = ctx.get('monitors')!
  const [job] = await service.claim(1, Date.now())
  const [[snapshot], committed] = await Promise.all([
    readMonitors(
      ctx.get('db')!,
      ctx.get('metrics')!,
      ctx.get('providers')!,
      ctx.get('vault')!,
      true,
      id,
    ),
    service.finish(job, { ok: true, message: 'OK' }, 1, Date.now()),
  ])
  expect(committed).toBe(true)
  expect(snapshot).toMatchObject({ status: 'PENDING', recent: [], uptime: null })
  expect(await f.api<Monitor>('/monitors/' + id)).toMatchObject({
    status: 'UP',
    recent: [{ ok: true }],
    uptime: 100,
  })
})

it('keeps the latest 36 samples consistent with the results API when timestamps tie', async () => {
  const f = await manualScheduler()
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', probe)
  const db = f.app.ctx.get('db')!
  const now = Date.now()
  await db.tx(async (q) => {
    for (let i = 37; i > 0; i--)
      await q.run("INSERT INTO monitor_results VALUES(?,?,?,'UP',?,10,'',NULL,NULL,1)", [
        String(i).padStart(2, '0'),
        id,
        now,
        +(i === 37),
      ])
  })
  const path = '/monitors/' + id
  const samples = await f.api<{ ok: boolean }[]>(path + '/results?limit=36')
  const monitor = await f.api<Monitor>(path)
  expect(monitor.recent.map((sample) => sample.ok)).toEqual(samples.reverse().map((sample) => sample.ok))
})

it('does not cancel a check when a rename submits the same unsorted maintenance windows', async () => {
  const f = await manualScheduler()
  const now = Date.now() + 10_000
  const initial = {
    ...probe,
    windows: [
      { title: 'B', startsAt: now + 2000, endsAt: now + 3000 },
      { title: 'A', startsAt: now + 1000, endsAt: now + 1500 },
    ],
  }
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', initial)
  const service = f.app.ctx.get('monitors')!
  const [job] = await service.claim(1, now)
  await f.api('/monitors/' + id, 'PUT', { ...initial, name: 'Renamed' })
  expect(await service.finish(job, { ok: true, message: 'OK' }, 1, now + 1)).toBe(true)
})

it('updates an existing incident when severity and schedule change together', async () => {
  const f = await manualScheduler()
  const initial = { ...probe, failureThreshold: 1 }
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', initial)
  const service = f.app.ctx.get('monitors')!
  const [job] = await service.claim(1, Date.now())
  await service.finish(job, { ok: false, message: 'Unavailable' }, 1, Date.now())
  await f.app.ctx.get('incidents')!.drain()
  await f.api('/monitors/' + id, 'PUT', { ...initial, intervalSec: 30, severity: 'Warning' })
  await f.app.ctx.get('incidents')!.drain()
  expect(await f.api('/incidents')).toMatchObject([
    { monitorId: id, severity: 'Warning', status: 'open', failures: 1 },
  ])
})

it('reads overview counts and history on the same side of a concurrent result', async () => {
  const f = await manualScheduler()
  await f.api<MonitorSaved>('/monitors', 'POST', probe)
  const service = f.app.ctx.get('monitors')!
  const [job] = await service.claim(1, Date.now())
  // Invoke the registered route directly to queue a real write just behind its first read.
  let overview!: Handler
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.provide('db', f.app.ctx.get('db')!)
  ctx.provide('api', {
    ...f.app.ctx.get('api')!,
    route(_ctx, _method, path, _permission, handler) {
      if (path === '/overview') overview = handler
    },
  })
  await statisticsPlugin.apply(ctx, {})
  const [before, committed] = await Promise.all([
    overview({ query: new URLSearchParams() } as ApiRequest),
    service.finish(job, { ok: true, message: 'OK' }, 1, Date.now()),
  ])
  expect(committed).toBe(true)
  expect(before).toMatchObject({ counts: { PENDING: 1, UP: 0 }, samples: 0 })
  expect(await f.api('/overview')).toMatchObject({ counts: { UP: 1 }, samples: 1 })
})

it('preserves an elapsed maintenance boundary when a push wakes the scheduler', async () => {
  const f = await manualScheduler()
  const { now, clock } = freezeTime()
  const { id, pushKey } = await f.api<MonitorSaved>('/monitors', 'POST', {
    ...heartbeat,
    windows: [{ title: 'Offline', startsAt: now + 1000, endsAt: now + 2000 }],
  })
  clock.mockReturnValue(now + 2001)
  await f.api('/push/' + pushKey, 'POST')
  const [job] = await f.app.ctx.get('monitors')!.claim(1, Date.now())
  expect(job.lastHeartbeatAt).toBe(now + 2001)
  const events = await f.api<MonitorEvent[]>('/events?monitorId=' + id)
  expect(events.map((e) => e.status)).toEqual(['PENDING', 'MAINTENANCE', 'PENDING'])
})

it('does not add a successful sample for an unseen push when the provider unloads before commit', async () => {
  const f = await manualScheduler()
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
    ...heartbeat,
    config: { graceSec: 60 },
  })
  const service = f.app.ctx.get('monitors')!
  const at = Date.now() + 6000
  const [job] = await service.claim(1, at)
  await f.app.configure('monitor-heartbeat', { enabled: false })
  await service.finish(job, { ok: true, message: 'Waiting', nextCheckAt: at + 50_000 }, 1, at)
  expect(await f.api<Monitor>('/monitors/' + id)).toMatchObject({
    status: 'PENDING',
    heartbeatAt: null,
    recent: [],
  })
})

it.each(['provider reload', 'schedule edit'])(
  'retains a missed maintenance window across a %s',
  async (change) => {
    const f = await manualScheduler()
    const { now, clock } = freezeTime()
    const initial = {
      ...probe,
      windows: [{ title: 'Work', startsAt: now + 1000, endsAt: now + 2000 }],
    }
    const { id } = await f.api<MonitorSaved>('/monitors', 'POST', initial)
    const service = f.app.ctx.get('monitors')!
    const [first] = await service.claim(1, now)
    await service.finish(first, { ok: false, message: 'First failure' }, 1, now)
    clock.mockReturnValue(now + 3000)
    if (change === 'provider reload') await f.app.configure('monitor-http', { reload: true })
    else await f.api('/monitors/' + id, 'PUT', { ...initial, intervalSec: 30 })
    const [next] = await service.claim(1, Date.now())
    await service.finish(next, { ok: false, message: 'Second failure' }, 1, Date.now())
    expect(await f.api<Monitor>('/monitors/' + id)).toMatchObject({ status: 'PENDING', failures: 1 })
  },
)

it('accounts for both maintenance windows when a check completes during the second', async () => {
  const f = await manualScheduler()
  const now = Date.now() + 10_000
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
    ...probe,
    windows: [
      { title: 'One', startsAt: now + 100, endsAt: now + 200 },
      { title: 'Two', startsAt: now + 300, endsAt: now + 400 },
    ],
  })
  const service = f.app.ctx.get('monitors')!
  const [job] = await service.claim(1, now)
  await service.finish(job, { ok: true, message: 'Late' }, 1, now + 350)
  expect(await service.claim(1, now + 350)).toEqual([])
  expect(await f.api<Monitor>('/monitors/' + id)).toMatchObject({
    status: 'MAINTENANCE',
    changedAt: now + 300,
    recent: [],
  })
  const events = await f.api<MonitorEvent[]>('/events?monitorId=' + id)
  expect(events.map((e) => e.status)).toEqual(['MAINTENANCE', 'PENDING', 'MAINTENANCE', 'PENDING'])
})

it('retains a missed maintenance window on a manual check before the next scheduler tick', async () => {
  const f = await manualScheduler()
  const { now, clock } = freezeTime()
  await f.app.configure('scheduler', { enabled: true, config: { tickMs: 5000 } })
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
    ...heartbeat,
    windows: [{ title: 'Work', startsAt: now + 1000, endsAt: now + 2000 }],
  })
  clock.mockReturnValue(now + 3000)
  await f.api('/monitors/bulk', 'POST', { ids: [id], action: 'check' })
  await vi.waitFor(async () => {
    const row = await f.app.ctx.get('db')!.one('SELECT due_at FROM monitors WHERE id=?', [id])
    expect(row).toEqual({ due_at: now + 5001 })
  })
  const events = await f.api<MonitorEvent[]>('/events?monitorId=' + id)
  expect(events.map((e) => e.status)).toEqual(['PENDING', 'MAINTENANCE', 'PENDING'])
})

it('rejects invalid provider metadata before it can misclassify or prevent a sample', async () => {
  const f = await manualScheduler()
  await f.api('/monitors', 'POST', probe)
  const [job] = await f.app.ctx.get('monitors')!.claim(1, Date.now())
  const { signal, network } = input({})
  const invalid: Record<string, unknown>[] = [
    { code: 200.5 },
    { certificateDays: Infinity },
    { latencyMs: 2 ** 31 },
    { degraded: 'false' },
  ]
  const failures = []
  for (const metadata of invalid) {
    const custom = {
      ...provider('http'),
      check: async () => ({ ok: true, message: 'OK', ...metadata }),
    }
    const { result } = await execute(job, custom, network, signal, new Set())
    failures.push(result)
  }
  expect(failures).toMatchObject(invalid.map(() => ({ ok: false, message: 'Check failed' })))
})
