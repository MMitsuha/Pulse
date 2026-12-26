import { randomUUID } from 'node:crypto'
import { expect, it, onTestFinished } from 'vitest'
import { alertFixture } from './helpers/alerts'

it('validates all policy channels before fallback conflicts and protects each reference', async () => {
  const a = await alertFixture()
  onTestFinished(a.close)
  const primary = await a.channel('primary')
  const escalation = await a.channel('escalation')
  const fallback = await a.channel('fallback')
  const policy = {
    name: 'On call',
    channelIds: [primary],
    escalations: [{ afterSec: 30, channelIds: [escalation] }],
    fallbackId: fallback,
  }
  for (const [overrides, error] of [
    [{ fallbackId: randomUUID() }, 'invalid_channel'],
    [{ fallbackId: primary, channelIds: [primary, randomUUID()] }, 'invalid_channel'],
    [{ fallbackId: primary }, 'invalid_fallback'],
    [{ fallbackId: escalation }, 'invalid_fallback'],
  ] as const) {
    const response = await a.f.request('/policies', 'POST', { ...policy, ...overrides })
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error })
  }
  await a.f.api('/policies', 'POST', policy)
  for (const id of [primary, escalation, fallback]) {
    const response = await a.f.request('/channels/' + id, 'DELETE')
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'in_use' })
  }
})

it('rechecks an edited rule delay without spending an attempt on a queued alert', async () => {
  const a = await alertFixture()
  onTestFinished(a.close)
  const policy = await a.policy([await a.channel('team')], { groupSec: 5 })
  const rule = await a.rule(policy)
  await a.monitor()
  await a.check(a.base, false)
  const [initial] = await a.deliveries()
  await a.f.api('/rules/' + rule.id, 'PUT', { ...rule, delaySec: 30 })
  await a.dispatch(a.base + 5000)
  expect(await a.deliveries()).toMatchObject([
    { id: initial.id, status: 'pending', dueAt: a.base + 30000, attempts: 0 },
  ])
  await a.dispatch(a.base + 30000)
  expect(a.received).toMatchObject([{ key: initial.id }])
})
