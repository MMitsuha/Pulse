import { expect, it, onTestFinished } from 'vitest'
import { alertFixture } from './helpers/alerts'
import type { Delivery } from '../packages/types/src'

async function setup() {
  const a = await alertFixture()
  onTestFinished(() => a.close())
  const p = await a.policy([await a.channel('team')], { groupSec: 10, repeatSec: 60 })
  await a.rule(p)
  const id = await a.monitor('Checkout')
  await a.check(a.base, false)
  return { a, p, id }
}

it.each(['repeatSec', 'cooldownSec'])(
  'rechecks %s for grouped reminders already waiting in the outbox',
  async (key) => {
    const { a, p } = await setup()
    await a.dispatch(a.base + 10000)
    await a.evaluate(a.base + 70000)
    const reminder = (await a.deliveries()).find((d) => d.kind === 'reminder')!
    expect(reminder.status).toBe('pending')
    await a.f.api('/policies/' + p.id, 'PUT', { ...p, [key]: 120 })
    await a.f.restart()
    await a.dispatch(a.base + 80000)
    expect(a.received).toHaveLength(1)
    expect(await a.f.api('/deliveries/' + reminder.id)).toMatchObject({
      dueAt: a.base + 130000,
      attempts: 0,
    })
    await a.dispatch(a.base + 129999)
    expect(a.received).toHaveLength(1)
    await a.dispatch(a.base + 130000)
    expect(a.received).toHaveLength(2)
    expect(a.received[1].key).toBe(reminder.id)
  },
)

it('retains a cancelled delivery in its monitor and incident history without enabling recovery', async () => {
  const { a, id } = await setup()
  const [incident] = await a.issues()
  const [initial] = await a.deliveries()
  await a.check(a.base + 5000, true)
  await a.dispatch(a.base + 10000)
  for (const filter of ['monitorId=' + id, 'incidentId=' + incident.id]) {
    expect(await a.f.api('/deliveries?status=cancelled&' + filter)).toMatchObject([
      { id: initial.id, status: 'cancelled', incidentIds: [incident.id] },
    ])
  }
  await a.evaluate(a.base + 15000)
  await a.dispatch(a.base + 25000)
  expect(a.received).toEqual([])
})

it('splits a paused member from a cancelled group without leaving it in the resend payload', async () => {
  const { a, id } = await setup()
  const second = await a.monitor('Inventory')
  await a.check(a.base + 1000, false, [second])
  const [original] = await a.deliveries()
  const issues = await a.issues()
  const first = issues.find((i) => i.monitorId === id)!
  await a.f.api('/incidents/' + first.id + '/acknowledge', 'POST', {})
  await a.f.api('/monitors/bulk', 'POST', { ids: [second], action: 'pause' })
  await a.dispatch(a.base + 10000)
  const cancelled = await a.f.api<Delivery>('/deliveries/' + original.id)
  expect(cancelled.status).toBe('cancelled')
  expect(cancelled.incidentIds).toEqual([first.id])
  expect(cancelled.title).toContain('Checkout')
  expect(await a.f.api('/deliveries?monitorId=' + second)).toMatchObject([{ status: 'pending' }])
  const manual = await a.f.api('/deliveries/' + original.id + '/resend', 'POST', {})
  expect((await a.f.api<Delivery>('/deliveries/' + manual.id)).incidentIds).toEqual([first.id])
})
