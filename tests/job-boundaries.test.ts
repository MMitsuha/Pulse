import { expect, it } from 'vitest'
import { fixture } from './helpers/app'
import type { MonitorEvent, MonitorSaved, Monitor } from '../packages/types/src'

const input = {
  name: 'Boundary',
  provider: 'heartbeat',
  authorized: true,
  intervalSec: 5,
  retries: 0,
  failureThreshold: 1,
}
it('isolates unreadable per-monitor credentials from the rest of the due batch', async () => {
  const f = await fixture()
  try {
    await f.setup()
    await f.app.configure('scheduler', { enabled: false })
    const first = await f.api<MonitorSaved>('/monitors', 'POST', input)
    const next = await f.api<MonitorSaved>('/monitors', 'POST', input)
    const ctx = f.app.ctx
    await ctx.get('db')!.run('UPDATE monitors SET config=? WHERE id=?', ['unreadable', first.id])
    const jobs = await ctx.get('monitors')!.claim(2, Date.now() + 10000)
    expect(jobs.map((j) => j.id)).toEqual([next.id])
    const list = await f.api<Monitor[]>('/monitors')
    expect(list.find((m) => m.id === first.id)).toMatchObject({
      status: 'PENDING',
      message: 'Configuration unavailable',
    })
    await f.api('/monitors/' + first.id, 'PUT', input)
    expect((await ctx.get('monitors')!.claim(2, Date.now() + 11000)).map((j) => j.id)).toEqual([
      first.id,
    ])
  } finally {
    await f.close()
  }
})
it('journals a complete short window crossed by a slow check, with no false sample', async () => {
  const f = await fixture()
  try {
    await f.setup()
    await f.app.configure('scheduler', { enabled: false })
    const service = f.app.ctx.get('monitors')!
    const now = Date.now() + 10000
    const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
      ...input,
      windows: [{ title: 'Work', startsAt: now + 5, endsAt: now + 25 }],
    })
    const [job] = await service.claim(1, now)
    expect(await service.finish(job, { ok: false, message: 'late' }, 1, now + 120)).toBe(true)
    expect(await f.api('/monitors/' + id + '/results')).toEqual([])
    const [fresh] = await service.claim(1, now + 150)
    expect(fresh.status).toBe('PENDING')
    const events = await f.api<MonitorEvent[]>('/events?monitorId=' + id)
    expect(events.map((e) => e.status)).toEqual(['PENDING', 'MAINTENANCE', 'PENDING'])
    expect(await f.api('/incidents')).toEqual([])
  } finally {
    await f.close()
  }
})
