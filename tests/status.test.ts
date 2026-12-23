import { once } from 'node:events'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import type {
  Incident,
  Monitor,
  MonitorSaved,
  PublicStatusPage,
  StatusPage,
} from '../packages/types/src'
import { credentials, fixture } from './helpers/app'

const base = { title: 'Customer services', slug: 'customer-services' }
const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII='
const publicPath = '/public/status/' + base.slug

describe('status pages', () => {
  it('keeps drafts private, enforces unique slugs and persists each publication independently', async () => {
    const f = await fixture()
    try {
      await f.setup()
      const changes: string[] = []
      f.app.ctx.get('bus')!.on('changed', (topic) => changes.push(topic))
      expect(await f.api('/status-pages')).toEqual([])
      const draft = await f.api<StatusPage>('/status-pages', 'POST', base)
      expect(draft.published).toBe(false)
      const other = await f.api<StatusPage>('/status-pages', 'POST', {
        title: 'Team',
        slug: 'team',
        published: true,
      })
      expect((await f.request(publicPath)).status).toBe(404)
      expect((await f.request('/status-pages', 'POST', base)).status).toBe(409)
      expect((await f.request('/status-pages/' + other.id, 'PUT', base)).status).toBe(409)
      const path = '/status-pages/' + draft.id
      const page = await f.api<StatusPage>(path, 'PUT', {
        ...draft,
        published: true,
        themeColor: '#a042cc',
        logo: png,
      })
      expect(changes.filter((topic) => topic === 'status')).toHaveLength(3)
      expect((await f.request(path, 'PUT', draft)).status).toBe(409)
      await f.restart()
      const published = await fetch(f.base + '/api' + publicPath)
      expect(published.status).toBe(200)
      expect(published.headers.get('cache-control')).toContain('no-store')
      expect(await published.json()).toEqual({
        title: base.title,
        description: '',
        themeColor: '#a042cc',
        logo: png,
        groups: [],
        notices: [],
        asOf: expect.any(Number),
      })
      expect(await f.api<StatusPage[]>('/status-pages')).toHaveLength(2)
      await f.api(path, 'PUT', { ...page, published: false })
      expect((await fetch(f.base + '/api' + publicPath)).status).toBe(404)
      expect(await f.api('/public/status/team')).toMatchObject({ title: 'Team' })
      await f.api('/status-pages/' + other.id, 'DELETE')
      expect((await f.request('/public/status/team')).status).toBe(404)
      expect((await f.request('/status-pages/' + other.id, 'DELETE')).status).toBe(404)
      expect((await f.request(path, 'DELETE')).status).toBe(200)
      expect((await f.request(path, 'PUT', base)).status).toBe(404)
      expect(await f.api('/status-pages')).toEqual([])
    } finally {
      await f.close()
    }
  })

  it('requires status:write for the entire management API including the list', async () => {
    const f = await fixture()
    try {
      await f.setup()
      const read = await f.api<{ value: string }>('/tokens', 'POST', {
        name: 'Reader',
        scopes: ['read'],
      })
      const write = await f.api<{ value: string }>('/tokens', 'POST', {
        name: 'Publisher',
        scopes: ['status:write'],
      })
      const page = await f.api<StatusPage>('/status-pages', 'POST', base, {
        authorization: 'Bearer ' + write.value,
      })
      const path = '/status-pages/' + page.id
      for (const role of ['operator', 'viewer']) {
        await f.api('/users', 'POST', { ...credentials, username: role, role })
      }
      await f.api('/login', 'POST', { ...credentials, username: 'viewer' })
      for (const [method, route] of [
        ['GET', '/status-pages'],
        ['POST', '/status-pages'],
        ['PUT', path],
        ['DELETE', path],
      ]) {
        const data = method === 'POST' || method === 'PUT' ? base : undefined
        expect((await f.request(route, method, data, { cookie: '' })).status).toBe(401)
        expect((await f.request(route, method, data)).status).toBe(403)
        expect(
          (await f.request(route, method, data, { authorization: 'Bearer ' + read.value })).status,
        ).toBe(403)
      }
      await f.api('/login', 'POST', { ...credentials, username: 'operator' })
      expect(await f.api('/status-pages')).toHaveLength(1)
      await f.api(path, 'PUT', { ...base, published: true })
      expect((await f.request(publicPath, 'POST', {})).status).toBe(404)
      expect((await f.request(publicPath, 'GET', undefined, { cookie: '' })).status).toBe(200)
      await f.api(path, 'DELETE')
    } finally {
      await f.close()
    }
  })

  it('rejects invalid branding, ambiguous service labels, unknown monitors and invalid notice windows', async () => {
    const f = await fixture()
    try {
      await f.setup()
      const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
        name: 'Secret host',
        provider: 'heartbeat',
        authorized: true,
      })
      const service = { monitorId: id, group: 'Online', name: 'App' }
      const notice = { kind: 'maintenance', title: 'Update', startsAt: Date.now() }
      for (const override of [
        { slug: 'unsafe/path' },
        { title: '  ' },
        { themeColor: 'url(file)' },
        { logo: 'https://example.org/logo.svg' },
        { logo: 'javascript:alert(0)' },
        { logo: 'data:image/svg+xml;base64,PHN2Zy8+' },
        { logo: 'data:image/png;base64,PHN2Zy8+' },
        { logo: png + 'AAAA' },
        { services: [{ monitorId: id }] },
        { services: [{ ...service, name: ' ' }] },
        { services: [{ ...service, group: '' }] },
        { services: [service, service] },
        { services: [{ ...service, monitorId: randomUUID() }] },
        { notices: [notice] },
        { notices: [{ ...notice, endsAt: notice.startsAt }] },
      ]) {
        expect((await f.request('/status-pages', 'POST', { ...base, ...override })).status).toBe(400)
      }
      expect(await f.api('/status-pages')).toEqual([])
    } finally {
      await f.close()
    }
  })

  it('keeps aliases per page across renames and removes routes while the plugin is disabled', async () => {
    const f = await fixture()
    try {
      await f.setup()
      const monitor = {
        name: 'Private workload',
        provider: 'heartbeat',
        authorized: true,
        intervalSec: 300,
      }
      const a = await f.api<MonitorSaved>('/monitors', 'POST', monitor)
      const b = await f.api<MonitorSaved>('/monitors', 'POST', { ...monitor, name: 'Private upload' })
      const page = await f.api<StatusPage>('/status-pages', 'POST', {
        ...base,
        published: true,
        services: [
          { monitorId: b.id, group: 'App', name: 'Sync' },
          { monitorId: a.id, group: 'App', name: 'Export' },
        ],
      })
      await f.api('/status-pages', 'POST', {
        title: 'Partner services',
        slug: 'partners',
        published: true,
        services: [{ monitorId: a.id, group: 'Reports', name: 'Downloads' }],
      })
      await f.api('/monitors/' + a.id, 'PUT', {
        ...monitor,
        name: 'Renamed internal task',
        group: 'Private queue',
      })
      const read = () => f.api<PublicStatusPage>(publicPath, 'GET', undefined, { cookie: '' })
      const customer = await read()
      expect(customer.groups).toMatchObject([
        {
          name: 'App',
          services: [
            { name: 'Sync', status: 'PENDING', uptime: null },
            { name: 'Export', status: 'PENDING', uptime: null },
          ],
        },
      ])
      expect(await f.api('/public/status/partners')).toMatchObject({
        groups: [{ name: 'Reports', services: [{ name: 'Downloads' }] }],
      })
      expect(JSON.stringify(customer)).not.toMatch(/partner|download|rename|internal|private/i)
      await f.api('/plugins/status-page', 'PUT', { enabled: false })
      expect((await f.request('/status-pages')).status).toBe(404)
      expect((await f.request(publicPath)).status).toBe(404)
      await f.api('/plugins/status-page', 'PUT', { enabled: true })
      expect((await read()).groups).toEqual(customer.groups)
      await f.api('/status-pages/' + page.id, 'PUT', { ...page, slug: 'store' })
      expect((await f.request(publicPath)).status).toBe(404)
      expect((await f.request('/public/status/store')).status).toBe(200)
    } finally {
      await f.close()
    }
  })

  it('strips PNG text metadata and rejects oversized dimensions and corrupt chunks', async () => {
    const f = await fixture()
    try {
      await f.setup()
      const prefix = 'data:image/png;base64,'
      const bytes = Buffer.from(png.slice(prefix.length), 'base64')
      const text = Buffer.from('tEXtComment\0Private filename')
      const metadata = Buffer.alloc(text.length + 8)
      metadata.writeUInt32BE(text.length - 4, 0)
      text.copy(metadata, 4)
      metadata.writeUInt32BE(crc32(text), text.length + 4)
      const upload = Buffer.concat([bytes.subarray(0, 33), metadata, bytes.subarray(33)])
      const page = await f.api<StatusPage>('/status-pages', 'POST', {
        ...base,
        published: true,
        logo: prefix + upload.toString('base64'),
      })
      expect((await f.api<PublicStatusPage>(publicPath)).logo).toBe(png)
      const path = '/status-pages/' + page.id
      bytes.writeUInt32BE(1025, 16)
      bytes.writeUInt32BE(crc32(bytes.subarray(12, 29)), 29)
      expect(
        (await f.request(path, 'PUT', { ...page, logo: prefix + bytes.toString('base64') })).status,
      ).toBe(400)
      upload[44] ^= 1
      expect(
        (await f.request(path, 'PUT', { ...page, logo: prefix + upload.toString('base64') })).status,
      ).toBe(400)
      expect((await f.api<PublicStatusPage>(publicPath)).logo).toBe(png)
    } finally {
      await f.close()
    }
  })

  it('projects real probes, weighted history and only public labels and time ranges', async () => {
    let healthy = false
    const server = createServer((_, reply) =>
      reply.writeHead(healthy ? 200 : 503).end('Private backend response'),
    )
    const f = await fixture({ allowedHosts: ['127.0.0.1'] })
    try {
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('missing_port')
      await f.setup()
      const now = Date.now()
      const day = 86400000
      const upcoming = { startsAt: now + day, endsAt: now + day * 2 }
      const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
        name: 'Private monitor',
        group: 'Private cluster',
        provider: 'http',
        authorized: true,
        retries: 0,
        failureThreshold: 1,
        config: {
          url: 'http://127.0.0.1:' + address.port + '/private-upstream',
          headers: { 'X-Test': 'Private token' },
        },
        windows: [{ ...upcoming, title: 'Private upgrade plan' }],
      })
      const { id: backup } = await f.api<MonitorSaved>('/monitors', 'POST', {
        name: 'Private backup',
        provider: 'heartbeat',
        authorized: true,
        windows: [{ title: 'Private backup window', startsAt: now - day, endsAt: now + day }],
      })
      const { id: hidden } = await f.api<MonitorSaved>('/monitors', 'POST', {
        name: 'Private unrelated',
        provider: 'heartbeat',
        authorized: true,
      })
      const sampledAt = await vi.waitFor(
        async () => {
          const monitor = await f.api<Monitor>('/monitors/' + id)
          expect(monitor.status).toBe('DOWN')
          expect(monitor.checkedAt).toBeTypeOf('number')
          return monitor.checkedAt!
        },
        { timeout: 5000 },
      )
      const db = f.app.ctx.get('db')!
      const metrics = f.app.ctx.get('metrics')!
      const incidentId = await vi.waitFor(
        async () => {
          const [incident] = await f.api<Incident[]>('/incidents?monitorId=' + id)
          expect(incident).toMatchObject({ status: 'open', startedAt: sampledAt, endedAt: null })
          return incident.id
        },
        { timeout: 5000 },
      )
      await f.api('/incidents/' + incidentId + '/acknowledge', 'POST', {})
      await db.tx(async (q) => {
        for (const offset of [day, day, 32 * day]) {
          await metrics.record(q, id, sampledAt - offset, { ok: true, message: 'Private result' })
        }
      })
      const services = [
        { monitorId: id, name: 'Store', group: 'Shop', internal: 'Private note' },
        { monitorId: backup, name: 'Archive', group: 'Storage' },
      ]
      const notice = {
        kind: 'incident',
        title: 'Checkout delays',
        startsAt: now - 1000,
        endsAt: null,
        body: 'Investigating',
      }
      const scheduled = { kind: 'maintenance', title: 'Planned update', body: '', ...upcoming }
      const page = await f.api<StatusPage>('/status-pages', 'POST', {
        ...base,
        published: true,
        services,
        notices: [{ ...notice, monitorId: id, error: 'Private error' }, scheduled],
      })
      const read = () => f.api<PublicStatusPage>(publicPath, 'GET', undefined, { cookie: '' })
      const snapshot = await read()
      expect(snapshot.groups).toHaveLength(2)
      expect(snapshot.notices).toEqual(expect.arrayContaining([notice, scheduled]))
      expect(snapshot.groups[0].name).toBe('Shop')
      const service = snapshot.groups[0].services[0]
      expect(Object.keys(service).sort()).toEqual([
        'history',
        'incidents',
        'maintenance',
        'name',
        'status',
        'uptime',
      ])
      expect(service).toMatchObject({ name: 'Store', status: 'DOWN', maintenance: [upcoming] })
      expect(service.incidents).toEqual([{ startsAt: sampledAt, endsAt: null }])
      expect(service.uptime).toBeCloseTo(66.6667, 3)
      expect(service.history).toHaveLength(30)
      const sampleDay = Math.floor(sampledAt / day) * day
      expect(service.history.filter((point) => point.uptime !== null)).toEqual([
        { at: sampleDay - day, uptime: 100 },
        { at: sampleDay, uptime: 0 },
      ])
      expect(snapshot.groups[1].services[0]).toMatchObject({
        name: 'Archive',
        status: 'MAINTENANCE',
        uptime: null,
      })
      const wire = JSON.stringify(snapshot)
      expect(wire).not.toMatch(
        /private|127\.0\.0\.1|unexpected HTTP|monitorId|config|message|severity|latency|provider|admin|acknowledged/i,
      )
      for (const value of [id, backup, hidden, incidentId, page.id]) expect(wire).not.toContain(value)

      healthy = true
      await f.api('/monitors/bulk', 'POST', { ids: [id], action: 'check' })
      await vi.waitFor(
        async () => {
          const recovered = (await read()).groups[0].services[0]
          expect(recovered).toMatchObject({ status: 'UP', uptime: 75 })
          expect(recovered.incidents).toEqual([{ startsAt: sampledAt, endsAt: expect.any(Number) }])
        },
        { timeout: 5000 },
      )
      await f.api('/monitors/bulk', 'POST', { ids: [id], action: 'pause' })
      expect((await read()).groups[0].services[0].status).toBe('PAUSED')
      await f.api('/monitors/bulk', 'POST', { ids: [id], action: 'delete' })
      expect((await read()).groups.map((group) => group.name)).toEqual(['Storage'])
      const current = (await f.api<StatusPage[]>('/status-pages')).find((p) => p.id === page.id)!
      expect(current.services.some((s) => s.monitorId === id)).toBe(false)
      await f.api('/status-pages/' + page.id, 'PUT', { ...current, published: false })
      expect((await f.request(publicPath)).status).toBe(404)
    } finally {
      server.closeAllConnections()
      server.close()
      await f.close()
    }
  })
})
