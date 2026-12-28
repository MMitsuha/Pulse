import { expect, it } from 'vitest'
import { alertFixture } from './helpers/alerts'

it('uses the shorter grouping window for new outages after a policy edit', async () => {
  const a = await alertFixture()
  try {
    const p = await a.policy([await a.channel('chat')], { groupSec: 60 })
    await a.rule(p)
    await a.monitor('A')
    await a.check(a.base, false)
    await a.f.api('/policies/' + p.id, 'PUT', { ...p, groupSec: 5 })
    const second = await a.monitor('B')
    await a.check(a.base + 5000, false, [second])
    await a.dispatch(a.base + 10000)
    expect(a.received.map((r) => r.body.title)).toEqual(['🔴 [Critical] B · DOWN'])
    await a.dispatch(a.base + 60000)
    expect(a.received.map((r) => r.body.title)).toEqual([
      '🔴 [Critical] B · DOWN',
      '🔴 [Critical] A · DOWN',
    ])
  } finally {
    await a.close()
  }
})

it('cancels a withdrawn backup without rearming a terminally failed primary', async () => {
  const a = await alertFixture()
  try {
    const p = await a.policy([await a.channel('fail')], {
      fallbackId: await a.channel('backup'),
      maxAttempts: 1,
    })
    await a.rule(p)
    await a.monitor()
    await a.check(a.base, false)
    await a.dispatch(a.base)
    expect((await a.deliveries()).find((d) => d.kind === 'fallback')?.status).toBe('pending')
    await a.f.api('/policies/' + p.id, 'PUT', { ...p, fallbackId: null })
    await a.dispatch(a.base + 1)
    await a.check(a.base + 5000, false)
    await a.dispatch(a.base + 5000)
    expect(a.received.map((r) => r.path)).toEqual(['/fail'])
    expect((await a.deliveries()).find((d) => d.kind === 'fallback')?.status).toBe('cancelled')
  } finally {
    await a.close()
  }
})

it('drops superseded first alerts when the original recipients are restored before dispatch', async () => {
  const a = await alertFixture()
  try {
    const p = await a.policy([await a.channel('chat')], { groupSec: 10 })
    const other = await a.channel('other')
    await a.rule(p)
    await a.monitor()
    await a.check(a.base, false)
    await a.f.api('/policies/' + p.id, 'PUT', { ...p, channelIds: [other] })
    await a.evaluate(a.base + 1000)
    await a.f.api('/policies/' + p.id, 'PUT', p)
    await a.evaluate(a.base + 2000)
    await a.f.restart()
    await a.dispatch(a.base + 12000)
    expect(a.received.map((r) => r.path)).toEqual(['/chat'])
    await a.check(a.base + 15000, true)
    await a.dispatch(a.base + 25000)
    expect(a.received.map((r) => r.body.title)).toEqual([
      '🔴 [Critical] API · DOWN',
      '✅ [Critical] API · UP',
    ])
  } finally {
    await a.close()
  }
})

it.each(['pause', 'maintenance'])('restarts a degradation streak after %s', async (interruption) => {
  const a = await alertFixture()
  try {
    await a.rule(await a.policy([await a.channel('chat')]), {
      statuses: ['DEGRADED'],
      minFailures: 2,
    })
    const id = await a.monitor('API', {
      responseThresholdMs: 10,
      windows:
        interruption === 'maintenance'
          ? [{ title: 'Work', startsAt: a.base + 5000, endsAt: a.base + 10000 }]
          : [],
    })
    await a.check(a.base, true)
    const [issue] = await a.issues()
    if (interruption === 'maintenance') {
      expect(await a.f.app.ctx.get('monitors')!.claim(1, a.base + 5000)).toEqual([])
    } else {
      await a.f.api('/monitors/bulk', 'POST', { ids: [id], action: 'pause' })
      await a.f.api('/monitors/bulk', 'POST', { ids: [id], action: 'resume' })
    }
    await a.check(a.base + 10000, true)
    expect(await a.issues()).toMatchObject([{ id: issue.id, failures: 1 }])
    expect(await a.deliveries()).toEqual([])
    await a.check(a.base + 15000, true)
    await a.dispatch(a.base + 15000)
    expect(a.received.map((r) => r.body.title)).toEqual(['⚠️ [Critical] API · DEGRADED'])
  } finally {
    await a.close()
  }
})

it('recovers a delivered escalation even when acknowledgment cancelled the initial retry', async () => {
  const a = await alertFixture()
  try {
    const p = await a.policy([await a.channel('fail')], {
      escalations: [{ afterSec: 1, channelIds: [await a.channel('oncall')] }],
    })
    await a.rule(p)
    await a.monitor()
    await a.check(a.base, false)
    await a.dispatch(a.base)
    await a.evaluate(a.base + 1000)
    await a.dispatch(a.base + 1000)
    const [issue] = await a.issues()
    await a.f.api('/incidents/' + issue.id + '/acknowledge', 'POST', {})
    await a.dispatch(a.base + 2000)
    expect((await a.deliveries()).find((d) => d.kind === 'initial')?.status).toBe('cancelled')

    await a.check(a.base + 5000, true)
    await a.dispatch(a.base + 5000)
    expect(a.received.map((r) => [r.path, r.body.title])).toEqual([
      ['/fail', '🔴 [Critical] API · DOWN'],
      ['/oncall', '🚨 [Critical] API · DOWN'],
      ['/oncall', '✅ [Critical] API · UP'],
    ])
  } finally {
    await a.close()
  }
})

it('does not forward a failed recovery to a backup that never received the outage', async () => {
  const a = await alertFixture()
  try {
    const primary = await a.channel('chat')
    await a.rule(await a.policy([primary], { fallbackId: await a.channel('backup'), maxAttempts: 1 }))
    await a.monitor()
    await a.check(a.base, false)
    await a.dispatch(a.base)
    await a.f.api('/channels/' + primary, 'PUT', {
      name: 'chat',
      provider: 'webhook',
      enabled: false,
      config: { url: a.url + '/chat' },
    })
    await a.check(a.base + 5000, true)
    await a.dispatch(a.base + 5000)
    await a.dispatch(a.base + 5001)
    expect((await a.deliveries()).find((d) => d.kind === 'recovery')?.status).toBe('failed')
    expect(a.received.map((r) => r.path)).toEqual(['/chat'])
  } finally {
    await a.close()
  }
})

it('keeps a new outage out of an expired group deferred by maintenance across restart', async () => {
  const a = await alertFixture()
  try {
    await a.rule(await a.policy([await a.channel('chat')], { groupSec: 10 }))
    const first = await a.monitor('A', {
      windows: [{ title: 'Work', startsAt: a.base + 5000, endsAt: a.base + 60000 }],
    })
    await a.check(a.base, false)
    await a.dispatch(a.base + 10000)
    expect(await a.deliveries()).toMatchObject([
      { status: 'pending', attempts: 0, dueAt: a.base + 60000 },
    ])

    await a.f.restart()
    const second = await a.monitor('B')
    await a.check(a.base + 11000, false, [second])
    await a.dispatch(a.base + 21000)
    expect(a.received.map((r) => r.body.title)).toEqual(['🔴 [Critical] B · DOWN'])

    await a.check(a.base + 60000, false, [first])
    await a.dispatch(a.base + 60000)
    expect(a.received.map((r) => r.body.title)).toEqual([
      '🔴 [Critical] B · DOWN',
      '🔴 [Critical] A · DOWN',
    ])
  } finally {
    await a.close()
  }
})
