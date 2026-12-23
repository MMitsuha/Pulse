import { it, expect, onTestFinished } from 'vitest'
import { Context } from 'cordis'
import type { Handler } from '../packages/sdk/src'
import type { MonitorSaved, StatusPage } from '../packages/types/src'
import { statusPagePlugin } from '../plugins/status-page'
import { snapshot } from '../plugins/status-page/snapshot'
import { fixture } from './helpers/app'

async function published() {
  const f = await fixture()
  onTestFinished(() => f.close())
  await f.setup()
  await f.app.configure('scheduler', { enabled: false })
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
    name: 'Service',
    provider: 'http',
    config: { url: 'https://fixture.test/health' },
    intervalSec: 5,
    failureThreshold: 1,
  })
  const page = await f.api<StatusPage>('/status-pages', 'POST', {
    title: 'Status',
    slug: 'services',
    published: true,
    services: [{ monitorId: id, name: 'Public API', group: 'Applications' }],
  })
  return { f, db: f.app.ctx.get('db')!, scheduler: f.app.ctx.get('monitors')!, page }
}
it('bounds public metrics, state and resolution times to the same instant even after a clock correction', async () => {
  const { f, db, scheduler, page } = await published()
  const start = Date.UTC(2028, 5, 1, 10)
  for (const [at, ok] of [
    [start, false],
    [start + 5000, true],
  ] as const) {
    const [job] = await scheduler.claim(1, at)
    await scheduler.finish(job, { ok, message: ok ? 'ready' : 'timeout' }, 1, at)
    await f.app.ctx.get('incidents')!.drain()
  }
  const before = (await snapshot(db, page, start)).groups[0].services[0]
  expect(before).toMatchObject({
    status: 'DOWN',
    uptime: 0,
    incidents: [{ startsAt: start, endsAt: null }],
  })
  expect(before.history.at(-1)?.uptime).toBe(0)
  const after = (await snapshot(db, page, start + 5000)).groups[0].services[0]
  expect(after).toMatchObject({
    status: 'UP',
    uptime: 50,
    incidents: [{ startsAt: start, endsAt: start + 5000 }],
  })
})
it('serves the public page from one consistent database read across concurrent writes', async () => {
  const { f, db, scheduler } = await published()
  const [job] = await scheduler.claim(1, Date.now())
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.provide('db', db)
  ctx.provide('bus', f.app.ctx.get('bus')!)
  let read!: Handler
  ctx.provide('api', {
    ...f.app.ctx.get('api')!,
    route(_ctx, _method, path, _permission, handler) {
      if (path === '/public/status/:slug') read = handler
    },
  })
  await statusPagePlugin.apply(ctx, {})
  const [before, committed] = await Promise.all([
    read({
      params: { slug: 'services' },
      body: undefined,
      query: new URLSearchParams(),
      ip: '127.0.0.1',
      user: null,
      setSession: () => {},
    }),
    scheduler.finish(job, { ok: true, message: 'OK' }, 1, Date.now()),
  ])
  expect(committed).toBe(true)
  expect(before).toMatchObject({ groups: [{ services: [{ status: 'PENDING', uptime: null }] }] })
  expect(await f.api('/public/status/services')).toMatchObject({
    groups: [{ services: [{ status: 'UP', uptime: 100 }] }],
  })
})
