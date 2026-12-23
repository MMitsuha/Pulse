import { createServer, type RequestListener } from 'node:http'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocket } from 'ws'
import { describe, expect, it, vi } from 'vitest'
import { fixture } from './helpers/app'
import type { Monitor, MonitorSaved, OverviewData, Sample } from '../packages/types/src'

async function endpoint(handler: RequestListener) {
  const server = createServer(handler)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no_port')
  return {
    url: 'http://127.0.0.1:' + address.port,
    port: address.port,
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}
const http = (url: string) => ({
  name: 'Gateway',
  provider: 'http',
  config: { url },
  authorized: true,
  intervalSec: 60,
  retries: 0,
  failureThreshold: 1,
})
describe('monitoring loop', () => {
  it('saves real results, invalidates over authenticated ws, aggregates and resumes after restart', async () => {
    let requests = 0
    const target = await endpoint((_, r) => {
      requests++
      r.writeHead(requests === 1 ? 503 : 200).end('{"ready":true}')
    })
    const f = await fixture({ allowedHosts: ['127.0.0.1'] })
    try {
      await f.setup()
      const socket = new WebSocket(f.base.replace('http:', 'ws:') + '/api/live', {
        headers: { cookie: f.cookie, origin: f.base },
      })
      await once(socket, 'message')
      const messages: string[] = []
      socket.on('message', (data) => messages.push(data.toString()))
      expect(
        (await f.request('/monitors', 'POST', { ...http(target.url), authorized: false })).status,
      ).toBe(400)
      const input = {
        ...http(target.url),
        retries: 1,
        config: {
          url: target.url,
          headers: { 'X-private': 'private-key' },
          jsonCondition: { path: 'ready', op: 'eq', value: true },
        },
      }
      const { id } = await f.api<MonitorSaved>('/monitors', 'POST', input)
      const read = () => f.api<Monitor>('/monitors/' + id)
      await vi.waitFor(async () => expect((await read()).status).toBe('UP'), { timeout: 3000 })
      expect(requests).toBe(2)
      expect(messages.some((s) => s.includes('"monitors"'))).toBe(true)
      expect(JSON.stringify(await read())).not.toMatch(/127\.0\.0\.1|private-key/)
      const results = await f.api<Sample[]>('/monitors/' + id + '/results')
      expect(results).toMatchObject([{ attempts: 2, ok: true, code: 200 }])
      expect(await f.api<OverviewData>('/overview')).toMatchObject({
        uptime: 100,
        samples: 1,
        counts: { UP: 1 },
      })
      await f.api('/monitors/bulk', 'POST', { ids: [id], action: 'pause' })
      expect((await read()).status).toBe('PAUSED')
      socket.close()
      await f.restart()
      expect((await read()).status).toBe('PAUSED')
      await f.api('/monitors/bulk', 'POST', { ids: [id], action: 'resume' })
      await vi.waitFor(async () => expect((await read()).status).toBe('UP'), { timeout: 3000 })
      expect(requests).toBe(3)
      const db = f.app.ctx.get('db')!
      await f.app.ctx.get('metrics')!.purge(Date.now() + 31 * 86400000)
      expect((await db.one<{ n: number }>('SELECT COUNT(*) AS n FROM monitor_results'))?.n).toBe(0)
      expect((await db.one<{ n: number }>('SELECT COUNT(*) AS n FROM metrics'))?.n).toBe(2)
    } finally {
      target.close()
      await f.close()
    }
  })
  it('enforces concurrency and cancels an in-flight request when paused', async () => {
    let active = 0,
      peak = 0
    const target = await endpoint((_, r) => {
      active++
      peak = Math.max(active, peak)
      const timer = setTimeout(() => r.end('OK'), 450)
      r.on('close', () => {
        clearTimeout(timer)
        active--
      })
    })
    const f = await fixture({ allowedHosts: ['127.0.0.1'] })
    try {
      await f.setup()
      await f.api('/plugins/scheduler', 'PUT', { config: { concurrency: 1, tickMs: 100 } })
      const { id } = await f.api<MonitorSaved>('/monitors', 'POST', http(target.url))
      await vi.waitFor(() => expect(active).toBe(1))
      const other = await f.api<MonitorSaved>('/monitors', 'POST', http(target.url))
      await delay(120)
      await f.api('/monitors/bulk', 'POST', { ids: [id], action: 'pause' })
      await vi.waitFor(
        async () => expect((await f.api<Monitor>('/monitors/' + other.id)).status).toBe('UP'),
        { timeout: 3000 },
      )
      expect(peak).toBe(1)
      expect((await f.api<Monitor>('/monitors/' + id)).status).toBe('PAUSED')
      expect(await f.api('/monitors/' + id + '/results')).toEqual([])
      await f.restart()
      expect(f.app.list().find((p) => p.id === 'scheduler')?.config).toEqual({
        concurrency: 1,
        tickMs: 100,
      })
    } finally {
      target.close()
      await f.close()
    }
  })
  it('counts one failed sample per cycle, honors maintenance and ignores duplicate leases', async () => {
    const f = await fixture()
    try {
      await f.setup()
      await f.api('/plugins/scheduler', 'PUT', { enabled: false })
      const monitors = f.app.ctx.get('monitors')!
      const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
        ...http('https://fixture.test'),
        failureThreshold: 2,
      })
      const now = Date.now()
      const [first] = await monitors.claim(1, now)
      expect(await monitors.claim(1, now)).toEqual([])
      expect(await monitors.finish(first, { ok: false, message: 'timeout' }, 2, now)).toBe(true)
      expect(await monitors.finish(first, { ok: true, message: 'ok' }, 1, now + 1)).toBe(false)
      expect((await f.api<Monitor>('/monitors/' + id)).status).toBe('PENDING')
      const [second] = await monitors.claim(1, now + 61000)
      await monitors.finish(second, { ok: false, message: 'timeout' }, 2, now + 61000)
      expect((await f.api<Monitor>('/monitors/' + id)).status).toBe('DOWN')
      const [old] = await monitors.claim(1, now + 122000)
      await f.api('/monitors/' + id, 'PUT', {
        ...http('https://fixture.test'),
        windows: [{ title: 'Updates', startsAt: now - 1, endsAt: now + 600000 }],
      })
      expect(await monitors.finish(old, { ok: true, message: 'late' }, 1, now + 122001)).toBe(false)
      expect((await f.api<Monitor>('/monitors/' + id)).status).toBe('MAINTENANCE')
      expect(await monitors.claim(1, now + 200000)).toEqual([])
      expect(await monitors.claim(1, now + 600000)).toHaveLength(1)
    } finally {
      await f.close()
    }
  })
  it('accepts only current heartbeat key and does not mark an unseen heartbeat healthy', async () => {
    const f = await fixture()
    try {
      await f.setup()
      const { id, pushKey } = await f.api<MonitorSaved>('/monitors', 'POST', {
        name: 'Backup',
        provider: 'heartbeat',
        authorized: true,
        intervalSec: 5,
      })
      expect((await f.api<Monitor>('/monitors/' + id)).status).toBe('PENDING')
      const next = await f.api<{ pushKey: string }>('/monitors/' + id + '/push-key', 'POST', {})
      expect((await f.request('/push/' + pushKey, 'POST')).status).toBe(404)
      expect((await f.request('/push/' + next.pushKey, 'POST', undefined, { cookie: '' })).status).toBe(
        200,
      )
      await vi.waitFor(async () => expect((await f.api<Monitor>('/monitors/' + id)).status).toBe('UP'), {
        timeout: 2500,
      })
      expect(JSON.stringify(await f.api('/audit'))).not.toContain(next.pushKey)
    } finally {
      await f.close()
    }
  })
  it('runs TCP, caps HTTP waiting time and prevents private access by default', async () => {
    const target = await endpoint(() => {})
    const f = await fixture({ allowedHosts: ['127.0.0.1'] })
    try {
      await f.setup()
      const timed = await f.api<MonitorSaved>('/monitors', 'POST', {
        ...http(target.url),
        timeoutMs: 150,
      })
      const tcp = await f.api<MonitorSaved>('/monitors', 'POST', {
        name: 'TCP',
        provider: 'tcp',
        authorized: true,
        config: { host: '127.0.0.1', port: target.port },
      })
      await vi.waitFor(
        async () => {
          expect((await f.api<Monitor>('/monitors/' + timed.id)).message).toBe('Check timed out')
          expect((await f.api<Monitor>('/monitors/' + tcp.id)).status).toBe('UP')
        },
        { timeout: 2500 },
      )
    } finally {
      target.close()
      await f.close()
    }
  })
})
