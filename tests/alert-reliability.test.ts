import { expect, it, describe } from 'vitest'
import { alertFixture } from './helpers/alerts'
import { credentials } from './helpers/app'

describe('queue and incident interleavings', () => {
  it('delivers the unpaused group member immediately and defers only the paused source', async () => {
    const a = await alertFixture()
    try {
      const p = await a.policy([await a.channel('chat')], { groupSec: 10 })
      await a.rule(p)
      const id = await a.monitor('A')
      await a.monitor('B')
      await a.check(a.base, false)
      await a.f.api('/monitors/bulk', 'POST', { ids: [id], action: 'pause' })
      await a.dispatch(a.base + 10000)
      expect(a.received.map((r) => r.body.title)).toEqual(['🔴 [Critical] B · DOWN'])
      await a.f.api('/monitors/bulk', 'POST', { ids: [id], action: 'resume' })
      await a.check(a.base + 15000, false, [id])
      await a.dispatch(a.base + 45000)
      expect(a.received.map((r) => r.body.title)).toEqual([
        '🔴 [Critical] B · DOWN',
        '🔴 [Critical] A · DOWN',
      ])
    } finally {
      await a.close()
    }
  })
  it('never sends a recovery for an unconfirmed lease or a filtered source', async () => {
    const a = await alertFixture()
    try {
      await a.rule(await a.policy([await a.channel('chat')], { groupSec: 10 }))
      const id = await a.monitor('One')
      await a.monitor('Two')
      await a.check(a.base, false)
      const first = (await a.issues()).find((i) => i.monitorId === id)!
      await a.f.api('/incidents/' + first.id + '/acknowledge', 'POST', {})
      await a.dispatch(a.base + 10000)
      await a.check(a.base + 11000, true)
      await a.dispatch(a.base + 21000)
      expect(a.received.map((r) => r.body.title)).toEqual([
        '🔴 [Critical] Two · DOWN',
        '✅ [Critical] Two · UP',
      ])
      await a.check(a.base + 30000, false)
      await a.f.app.ctx
        .get('db')!
        .run("UPDATE deliveries SET status='sending',lease_until=? WHERE status='pending'", [
          a.base + 90000,
        ])
      await a.check(a.base + 40000, true)
      await a.dispatch(a.base + 51000)
      await a.dispatch(a.base + 91000)
      expect(a.received).toHaveLength(2)
    } finally {
      await a.close()
    }
  })
  it('does not let late recovery retries override a newer incident', async () => {
    const a = await alertFixture()
    try {
      await a.rule(await a.policy([await a.channel('webhook')]))
      await a.monitor()
      await a.check(a.base, false)
      await a.dispatch(a.base)
      await a.check(a.base + 5000, true)
      await a.check(a.base + 10000, false)
      await a.dispatch(a.base + 11000)
      expect(a.received.map((r) => r.body.title)).toEqual([
        '🔴 [Critical] API · DOWN',
        '🔴 [Critical] API · DOWN',
      ])
    } finally {
      await a.close()
    }
  })
  it('uses confirmed send times for cooldown and reminder timing', async () => {
    const a = await alertFixture()
    try {
      await a.rule(await a.policy([await a.channel('chat')], { repeatSec: 60, cooldownSec: 120 }))
      await a.monitor()
      await a.check(a.base, false)
      await a.check(a.base + 5000, true)
      await a.dispatch(a.base + 5000)
      await a.check(a.base + 10000, false)
      expect((await a.deliveries()).filter((d) => d.status === 'pending')).toHaveLength(1)
      await a.evaluate(a.base + 150000)
      await a.dispatch(a.base + 150000)
      expect(a.received).toHaveLength(1)
      await a.evaluate(a.base + 269999)
      await a.dispatch(a.base + 269999)
      expect(a.received).toHaveLength(1)
      await a.evaluate(a.base + 270000)
      await a.dispatch(a.base + 270000)
      expect(a.received).toHaveLength(2)
    } finally {
      await a.close()
    }
  })
  it('deduplicates the same fallback across failed parallel primary channels', async () => {
    const a = await alertFixture()
    try {
      const p = await a.policy([await a.channel('fail'), await a.channel('fail')], {
        fallbackId: await a.channel('backup'),
        maxAttempts: 1,
      })
      await a.rule(p)
      await a.monitor()
      await a.check(a.base, false)
      await a.dispatch(a.base)
      await a.dispatch(a.base + 1)
      expect(a.received.filter((r) => r.path === '/backup')).toHaveLength(1)
    } finally {
      await a.close()
    }
  })
  it('applies an edited rule to an existing incident and invalidates the previous channel', async () => {
    const a = await alertFixture()
    try {
      const old = await a.policy([await a.channel('former')], { groupSec: 10 })
      const changed = await a.policy([await a.channel('current')])
      const rule = await a.rule(old)
      await a.monitor()
      await a.check(a.base, false)
      await a.f.api('/rules/' + rule.id, 'PUT', { ...rule, policyId: changed.id })
      await a.evaluate(a.base + 11000)
      await a.dispatch(a.base + 11000)
      expect(a.received.map((r) => r.path)).toEqual(['/current'])
    } finally {
      await a.close()
    }
  })
  it('distinguishes a manual resolution by a user named system from actual recovery', async () => {
    const a = await alertFixture()
    try {
      await a.rule(await a.policy([await a.channel('chat')]))
      await a.monitor()
      await a.check(a.base, false)
      await a.dispatch(a.base)
      await a.f.api('/users', 'POST', { ...credentials, username: 'system', role: 'operator' })
      await a.f.api('/login', 'POST', { ...credentials, username: 'system' })
      const [i] = await a.issues()
      await a.f.api('/incidents/' + i.id + '/resolve', 'POST', {})
      await a.evaluate(a.base + 1)
      await a.dispatch(a.base + 1)
      expect(a.received[1].body.title).toContain('RESOLVED')
    } finally {
      await a.close()
    }
  })
})
