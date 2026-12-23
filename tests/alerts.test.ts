import { it, expect, describe, vi } from 'vitest'
import { alertFixture } from './helpers/alerts'

describe('durable alerts', () => {
  it('alerts once after three failed checks, escalates after five minutes, recovers with duration', async () => {
    const a = await alertFixture()
    try {
      const [chat, mail] = await Promise.all([a.channel('chat'), a.channel('mail')])
      const p = await a.policy([chat], { escalations: [{ afterSec: 300, channelIds: [mail] }] })
      await a.rule(p, { minFailures: 3, severities: ['Critical'] })
      await a.monitor()
      const start = a.base
      await a.check(start, false)
      await a.check(start + 5000, false)
      expect(await a.deliveries()).toEqual([])
      await a.check(start + 10000, false)
      await Promise.all([a.evaluate(start + 10001), a.evaluate(start + 10001)])
      await Promise.all([a.dispatch(start + 10001), a.dispatch(start + 10001)])
      expect(a.received.map((r) => r.path)).toEqual(['/chat'])
      await a.evaluate(start + 299999)
      expect(await a.deliveries()).toHaveLength(1)
      await a.evaluate(start + 300000)
      await a.dispatch(start + 300000)
      expect(a.received.map((r) => r.path)).toEqual(['/chat', '/mail'])
      await a.check(start + 301000, true)
      await a.dispatch(start + 301001)
      expect(await a.issues()).toMatchObject([
        { status: 'resolved', failures: 3, startedAt: start, endedAt: start + 301000 },
      ])
      expect(a.received).toHaveLength(4)
      for (const receipt of a.received.slice(2)) {
        expect(receipt.body.body).toContain('5m 1s')
        expect(receipt.body.title).toContain('UP')
      }
      expect((await a.deliveries()).map((d) => d.status)).toEqual(['sent', 'sent', 'sent', 'sent'])
      await a.evaluate(start + 500000)
      expect(await a.deliveries()).toHaveLength(4)
    } finally {
      await a.close()
    }
  })
  it('persists queued work, reclaims an expired lease, retries with the same key then delivers to backup', async () => {
    const a = await alertFixture()
    try {
      const primary = await a.channel('fail'),
        backup = await a.channel('backup')
      await a.rule(await a.policy([primary], { maxAttempts: 2, fallbackId: backup }))
      await a.monitor()
      await a.check(a.base, false)
      const [queued] = await a.deliveries()
      expect(queued.status).toBe('pending')
      await a.f.restart()
      await a.dispatch(a.base)
      expect((await a.deliveries())[0]).toMatchObject({
        status: 'retry',
        attempts: 1,
        error: 'Notification request failed (HTTP 503)',
      })
      await a.dispatch(a.base + 1999)
      expect(a.received).toHaveLength(1)
      await a.dispatch(a.base + 2000)
      expect(a.received.map((r) => r.key)).toEqual([queued.id, queued.id])
      const outstanding = (await a.deliveries()).find((d) => d.kind === 'fallback')!
      expect(outstanding.parentId).toBe(queued.id)
      await a.f.app.ctx
        .get('db')!
        .run("UPDATE deliveries SET status='sending',lease_until=?,lease_id=? WHERE id=?", [
          a.base + 4000,
          'prior-process',
          outstanding.id,
        ])
      await a.dispatch(a.base + 3999)
      expect(a.received).toHaveLength(2)
      await a.dispatch(a.base + 4000)
      expect(a.received[2].path).toBe('/backup')
      expect(a.received[2].key).toBe(outstanding.id)
      const resend = await a.f.api<{ id: string }>(
        '/deliveries/' + outstanding.id + '/resend',
        'POST',
        {},
      )
      await vi.waitFor(() => expect(a.received[3]?.key).toBe(resend.id), { timeout: 2000 })
      expect(resend.id).not.toBe(outstanding.id)
    } finally {
      await a.close()
    }
  })
  it('waits, aggregates, sends to multiple channels, repeats and stops on acknowledgment', async () => {
    const a = await alertFixture()
    try {
      const p = await a.policy([await a.channel('first'), await a.channel('second')], {
        groupSec: 10,
        repeatSec: 60,
      })
      await a.rule(p, { delaySec: 15 })
      await a.monitor('API')
      await a.monitor('Database')
      await a.monitor('Staging', { tags: ['test'] })
      await a.check(a.base, false)
      expect(await a.deliveries()).toHaveLength(0)
      await a.evaluate(a.base + 15000)
      expect(await a.deliveries()).toHaveLength(2)
      await a.dispatch(a.base + 24999)
      expect(a.received).toHaveLength(0)
      await a.dispatch(a.base + 25000)
      expect(a.received).toHaveLength(2)
      expect(a.received[0].body.body).toContain('API')
      expect(a.received[0].body.body).toContain('Database')
      expect(a.received[0].body.body).not.toContain('Staging')
      await a.evaluate(a.base + 75000)
      expect((await a.deliveries()).filter((d) => d.kind === 'reminder')).toHaveLength(0)
      await a.evaluate(a.base + 85000)
      await a.dispatch(a.base + 95000)
      expect(a.received).toHaveLength(4)
      for (const i of await a.issues()) await a.f.api('/incidents/' + i.id + '/acknowledge', 'POST', {})
      await a.evaluate(a.base + 300000)
      expect(await a.deliveries()).toHaveLength(4)
      const incident = (await a.issues())[0]
      expect(incident.status).toBe('acknowledged')
      await a.f.api('/incidents/' + incident.id + '/resolve', 'POST', {})
      expect((await a.issues()).find((i) => i.id === incident.id)?.status).toBe('resolved')
    } finally {
      await a.close()
    }
  })
  it('honors silence, cooldown, individual policies and non-executing custom templates', async () => {
    const a = await alertFixture()
    try {
      const template = {
        name: 'Status',
        title: '{{monitor.name}} · {{status}}',
        body: '{{kind}} after {{incident.duration}}',
      }
      const preview = await a.f.api('/templates/preview', 'POST', {
        template,
        variables: { 'monitor.name': 'API', status: 'DOWN' },
      })
      expect(preview.title).toBe('API · DOWN')
      const { id } = await a.f.api<{ id: string }>('/templates', 'POST', template)
      const p = await a.policy([await a.channel('alerts')], {
        cooldownSec: 100,
        silenceUntil: a.base + 10000,
        templateId: id,
        recovery: false,
      })
      await a.monitor('website', { policyId: p.id })
      await a.check(a.base, false)
      expect(await a.deliveries()).toHaveLength(0)
      await a.evaluate(a.base + 10000)
      await a.dispatch(a.base + 10000)
      expect(a.received[0].body.title).toBe('website · DOWN')
      await a.check(a.base + 15000, true)
      await a.check(a.base + 20000, false)
      expect(await a.deliveries()).toHaveLength(1)
      await a.evaluate(a.base + 109999)
      expect(await a.deliveries()).toHaveLength(1)
      await a.evaluate(a.base + 110000)
      expect(await a.deliveries()).toHaveLength(2)
      expect((await a.f.request('/templates/' + id, 'DELETE')).status).toBe(409)
    } finally {
      await a.close()
    }
  })
  it('cancels stale grouped failures before delivery and refuses credential transfer on endpoint changes', async () => {
    const a = await alertFixture()
    try {
      const channel = await a.channel('private')
      const edit = { name: 'Change', provider: 'webhook', config: { url: a.url + '/other' } }
      expect((await a.f.request('/channels/' + channel, 'PUT', edit)).status).toBe(400)
      expect(JSON.stringify(await a.f.api('/channels'))).not.toContain('sensitive-token')
      const p = await a.policy([channel], { groupSec: 10 })
      await a.rule(p)
      await a.monitor()
      await a.check(a.base, false)
      await a.check(a.base + 5000, true)
      await a.dispatch(a.base + 10000)
      expect(a.received).toEqual([])
      expect(await a.deliveries()).toMatchObject([{ status: 'cancelled' }])
    } finally {
      await a.close()
    }
  })
})
