import pg from 'pg'
import { randomUUID } from 'node:crypto'
import { it, expect, vi } from 'vitest'
import { alertFixture } from './helpers/alerts'
import type { Monitor, OverviewData, PublicStatusPage, StatusPage } from '../packages/types/src'

it.runIf(process.env.PULSE_TEST_POSTGRES)(
  'runs migration, monitoring, notifications, recovery and public projection on PostgreSQL',
  async () => {
    const url = new URL(process.env.PULSE_TEST_POSTGRES!)
    const client = new pg.Client({ connectionString: url.href })
    const schema = 'pulse_test_' + randomUUID().replaceAll('-', '')
    await client.connect()
    await client.query('CREATE SCHEMA ' + schema)
    try {
      url.searchParams.set('options', '-csearch_path=' + schema)
      const a = await alertFixture(url.href)
      try {
        const monitorId = await a.monitor('private-api')
        const p = await a.policy([await a.channel('webhook')])
        await a.rule(p)
        await a.check(a.base, false)
        const monitors = await a.f.api<Monitor[]>('/monitors')
        expect(monitors[0]).toMatchObject({ id: monitorId, status: 'DOWN', recent: [{ ok: false }] })
        expect(await a.deliveries()).toHaveLength(1)
        await a.f.restart()
        await Promise.all([a.dispatch(a.base), a.dispatch(a.base)])
        expect(a.received).toHaveLength(1)
        await a.check(a.base + 5000, true)
        await a.dispatch(a.base + 5000)
        expect(a.received).toHaveLength(2)
        const overview = await a.f.api<OverviewData>('/overview')
        expect(overview.counts.UP).toBe(1)
        // The fixture advances the clock. Read the same hour it wrote, including at :59.
        const data = await a.f.app.ctx.get('metrics')!.history('24h', undefined, a.base + 5000)
        expect(data.samples).toBe(2)
        expect(data.uptime).toBe(50)
        const [issue] = await a.issues()
        expect(issue.status).toBe('resolved')
        const { api } = a.f
        const template = await api('/monitor-templates', 'POST', { monitorId, name: 'Postgres preset' })
        expect(await api('/monitor-templates')).toMatchObject([{ id: template.id, provider: 'http' }])
        const { token } = await api('/monitors/' + monitorId + '/probes', 'POST', { region: 'East' })
        const { lease } = await api('/probe/claim', 'POST', { token, provider: 'http' })
        await api('/probe/report', 'POST', { token, lease, ok: true, latencyMs: 12 })
        expect(await api('/monitors/' + monitorId + '/probes')).toMatchObject([
          { region: 'East', status: 'UP' },
        ])
        expect(await api('/incidents/' + issue.id + '/report?lang=en')).toHaveProperty('markdown')
        expect(await api('/certificates')).toMatchObject({ certificates: [] })
        expect(await api('/incidents?status=resolved&q=PRIVATE-&monitorId=' + monitorId)).toMatchObject([
          { id: issue.id },
        ])
        expect(
          await api('/incidents/counts?before=' + issue.startedAt + ':' + issue.id + '&status=open'),
        ).toEqual({ open: 0, acknowledged: 0, resolved: 1 })
        expect(
          await api('/incidents/' + issue.id + '/notes', 'POST', { text: '复盘完成' }),
        ).toMatchObject({ author: 'admin', kind: 'note' })
        const [recovery, initial] = await a.deliveries()
        expect(
          await api(
            '/deliveries?incidentId=' +
              issue.id +
              '&status=sent&before=' +
              recovery.createdAt +
              ':' +
              recovery.id,
          ),
        ).toMatchObject([{ id: initial.id }])
        expect(await api('/deliveries/' + initial.id)).toMatchObject({ kind: 'initial', status: 'sent' })
        const path = '/monitors/' + monitorId + '/results'
        const [latest] = await api<{ id: string; at: number }[]>(path + '?limit=1')
        expect(await api(path + '?outcome=failed&before=' + latest.at + ':' + latest.id)).toMatchObject([
          { ok: false, at: a.base },
        ])
        const page = await a.f.api<StatusPage>('/status-pages', 'POST', {
          title: 'Status',
          slug: 'status',
          published: true,
          services: [{ monitorId, name: 'External service', group: 'Public' }],
        })
        // Match the public API's as-of clock to the simulated observations above.
        const clock = vi.spyOn(Date, 'now')
        try {
          const read = () => a.f.api<PublicStatusPage>('/public/status/' + page.slug)
          clock.mockReturnValue(a.base - 1)
          const pending = await read()
          expect(pending.groups[0].services[0]).toMatchObject({
            status: 'PENDING',
            uptime: null,
            incidents: [],
          })
          clock.mockReturnValue(a.base)
          const outage = await read()
          expect(outage.groups[0].services[0]).toMatchObject({
            status: 'DOWN',
            uptime: 0,
            incidents: [{ endsAt: null }],
          })
          clock.mockReturnValue(a.base + 5000)
          const details = await read()
          expect(details.groups[0].services[0]).toMatchObject({
            status: 'UP',
            uptime: 50,
            incidents: [{ endsAt: a.base + 5000 }],
          })
          expect(JSON.stringify(details)).not.toContain('private-api')
          const ids = [monitorId]
          const window = { title: 'Internal deploy', durationSec: 3600 }
          expect(await api('/monitors/bulk', 'POST', { ids, action: 'maintenance', window })).toEqual({
            affected: 1,
          })
          const muted = await read()
          expect(muted.groups[0].services[0].status).toBe('MAINTENANCE')
          expect(JSON.stringify(muted)).not.toContain(window.title)
          clock.mockReturnValue(a.base + 5100)
          expect(await api('/monitors/bulk', 'POST', { ids, action: 'end-maintenance' })).toEqual({
            affected: 1,
          })
          expect((await read()).groups[0].services[0]).toMatchObject({
            status: 'PENDING',
            maintenance: [],
          })
        } finally {
          clock.mockRestore()
        }
      } finally {
        await a.close()
      }
    } finally {
      // The random, isolated schema above exists only for this test.
      await client.query('DROP SCHEMA ' + schema + ' CASCADE')
      await client.end()
    }
  },
)
