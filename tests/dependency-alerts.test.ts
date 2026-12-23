import { expect, it, onTestFinished, vi } from 'vitest'
import type { Monitor } from '../packages/types/src'
import { alertFixture } from './helpers/alerts'

async function alerts() {
  const a = await alertFixture()
  onTestFinished(() => a.close())
  return a
}

it('retains samples and incidents, then reevaluates without another downstream sample after restart', async () => {
  const a = await alerts()
  const gateway = await a.monitor('Gateway')
  const database = await a.monitor('Database')
  const child = await a.monitor('API', { intervalSec: 3600, dependsOn: [gateway, database] })
  await a.rule(await a.policy([await a.channel('chat')]))
  await a.check(a.base, false)
  const issues = await a.issues()
  const childIssue = issues.find((i) => i.monitorId === child)!
  expect(childIssue).toMatchObject({ status: 'open', failures: 1 })
  expect(await a.f.api('/monitors/' + child + '/results')).toMatchObject([{ status: 'DOWN', ok: false }])
  expect(await a.deliveries()).toHaveLength(2)
  await a.dispatch(a.base)
  await a.f.restart()
  await a.check(a.base + 5000, true, [gateway])
  expect((await a.deliveries()).some((d) => d.incidentIds.includes(childIssue.id))).toBe(false)
  await a.check(a.base + 10000, true, [database])
  await a.dispatch(a.base + 10000)
  await a.evaluate(a.base + 15000)
  const relevant = (await a.deliveries()).filter((d) => d.incidentIds.includes(childIssue.id))
  expect(relevant).toMatchObject([{ kind: 'initial', status: 'sent' }])
  expect(await a.f.api('/monitors/' + child + '/results')).toHaveLength(1)
})

it('defers grouped sources separately and cancels an unsent alert without a spurious recovery', async () => {
  const a = await alerts()
  const upstream = await a.monitor('Gateway', { tags: [] })
  const child = await a.monitor('Checkout', { dependsOn: [upstream] })
  const other = await a.monitor('Other')
  await a.rule(await a.policy([await a.channel('chat')], { groupSec: 10 }))
  await a.check(a.base, false, [child, other])
  expect(await a.deliveries()).toHaveLength(1)
  await a.check(a.base + 5000, false, [upstream])
  await a.dispatch(a.base + 10000)
  expect(a.received).toHaveLength(1)
  expect(a.received[0].body.title).toContain('Other')
  expect(JSON.stringify(a.received[0].body)).not.toContain('Checkout')
  const issue = (await a.issues()).find((i) => i.monitorId === child)!
  const rows = async () => (await a.deliveries()).filter((d) => d.incidentIds.includes(issue.id))
  expect(await rows()).toMatchObject([{ status: 'pending', attempts: 0, kind: 'initial' }])
  await a.check(a.base + 15000, true, [child])
  await a.dispatch(a.base + 15000)
  await a.check(a.base + 20000, true, [upstream])
  await a.dispatch(a.base + 30000)
  expect(await rows()).toMatchObject([{ status: 'cancelled', attempts: 0 }])
  expect(a.received).toHaveLength(1)
})

it('holds queued retries and fallback until the upstream leaves DOWN, without spending attempts', async () => {
  const a = await alerts()
  const upstream = await a.monitor('Gateway', { responseThresholdMs: 10 })
  const policy = await a.policy([await a.channel('fail')], {
    maxAttempts: 2,
    fallbackId: await a.channel('backup'),
  })
  const child = await a.monitor('API', { dependsOn: [upstream], policyId: policy.id })
  await a.check(a.base, false, [child])
  await a.dispatch(a.base)
  await a.check(a.base + 1000, false, [upstream])
  await a.dispatch(a.base + 2000)
  expect(await a.deliveries()).toMatchObject([{ status: 'pending', attempts: 1 }])
  await a.check(a.base + 7000, true, [upstream])
  expect(await a.f.api('/monitors/' + upstream)).toMatchObject({ status: 'DEGRADED' })
  await a.dispatch(a.base + 7000)
  expect(await a.deliveries()).toMatchObject([
    { kind: 'fallback' },
    { kind: 'initial', status: 'failed' },
  ])
  await a.check(a.base + 12000, false, [upstream])
  await a.dispatch(a.base + 12000)
  expect((await a.deliveries())[0]).toMatchObject({ status: 'pending', attempts: 0 })
  await a.f.api('/monitors/bulk', 'POST', { ids: [upstream], action: 'pause' })
  await a.dispatch(a.base + 17000)
  expect(a.received.map((r) => r.path)).toEqual(['/fail', '/fail', '/backup'])
})

it('revalidates queued reminders and escalations after their grouping window closes', async () => {
  const a = await alerts()
  const upstream = await a.monitor('Gateway')
  const policy = await a.policy([await a.channel('chat')], {
    groupSec: 1,
    repeatSec: 2,
    escalations: [{ afterSec: 3, channelIds: [await a.channel('oncall')] }],
  })
  const child = await a.monitor('API', { dependsOn: [upstream], policyId: policy.id })
  await a.check(a.base, false, [child])
  await a.dispatch(a.base + 1000)
  await a.evaluate(a.base + 3000)
  const pending = (await a.deliveries()).filter((d) => d.status === 'pending')
  expect(pending.map((d) => d.kind).sort()).toEqual(['escalation', 'reminder'])
  await a.check(a.base + 3500, false, [upstream])
  await a.dispatch(a.base + 4000)
  expect(a.received).toHaveLength(1)
  await a.check(a.base + 9000, true, [upstream])
  await a.dispatch(a.base + 9000)
  expect(
    a.received
      .slice(1)
      .map((r) => r.key)
      .sort(),
  ).toEqual(pending.map((d) => d.id).sort())
})

it('checks only direct upstreams and ignores a stale DOWN during scheduled maintenance', async () => {
  const a = await alerts()
  const root = await a.monitor('Gateway', {
    tags: [],
    windows: [{ title: 'Work', startsAt: a.base + 5000, endsAt: a.base + 30000 }],
  })
  const middle = await a.monitor('API', { dependsOn: [root] })
  const child = await a.monitor('Web', { dependsOn: [middle] })
  const direct = await a.monitor('Database', { dependsOn: [root] })
  await a.rule(await a.policy([await a.channel('chat')]))
  await a.check(a.base, false, [root, child, direct])
  await a.dispatch(a.base)
  expect(a.received).toHaveLength(1)
  expect(a.received[0].body.title).toContain('Web')
  // Deliberately skip scheduler.claim at the window boundary.
  await a.evaluate(a.base + 5000)
  await a.dispatch(a.base + 5000)
  expect(a.received).toHaveLength(2)
  expect(a.received[1].body.title).toContain('Database')
})

it.each(['recovery', 'resolved'])(
  'does not suppress %s for notified recipients or manual resend',
  async (kind) => {
    const a = await alerts()
    const upstream = await a.monitor('Gateway')
    const policy = await a.policy([await a.channel('chat')], {
      repeatSec: 5,
      escalations: [{ afterSec: 5, channelIds: [await a.channel('oncall')] }],
    })
    const child = await a.monitor('API', { dependsOn: [upstream], policyId: policy.id })
    await a.check(a.base, false, [child])
    await a.dispatch(a.base)
    const [initial] = await a.deliveries()
    await a.check(a.base + 5000, false, [upstream])
    await a.dispatch(a.base + 5000)
    expect(await a.deliveries()).toHaveLength(1)
    // The API wakes a real-time dispatcher. Finish its lease before advancing the simulated clock.
    const waitForDelivery = (type: string) =>
      vi.waitFor(
        async () => {
          expect((await a.deliveries()).find((d) => d.kind === type)?.status).toBe('sent')
        },
        { timeout: 3000 },
      )
    await a.f.api('/deliveries/' + initial.id + '/resend', 'POST', {})
    await waitForDelivery('manual')
    if (kind === 'recovery') {
      await a.check(a.base + 10000, true, [child])
      await a.dispatch(a.base + 10000)
    } else {
      await a.f.api('/incidents/' + initial.incidentIds[0] + '/resolve', 'POST', {})
      await waitForDelivery('resolved')
    }
    expect(
      (await a.deliveries())
        .filter((d) => d.status === 'sent')
        .map((d) => d.kind)
        .sort(),
    ).toEqual(['initial', 'manual', kind].sort())
    expect(a.received.map((r) => r.path)).toEqual(['/chat', '/chat', '/chat'])
  },
)

it('rechecks newly edited dependencies before dispatch and releases them when cleared', async () => {
  const a = await alerts()
  const upstream = await a.monitor('Gateway', { tags: [] })
  const child = await a.monitor('API')
  await a.rule(await a.policy([await a.channel('chat')]))
  await a.check(a.base, false)
  const path = '/monitors/' + child
  const monitor = await a.f.api<Monitor>(path)
  await a.f.api(path, 'PUT', { ...monitor, dependsOn: [upstream] })
  await a.dispatch(a.base)
  expect(a.received).toHaveLength(0)
  await a.f.api(path, 'PUT', { ...monitor, dependsOn: [] })
  await a.evaluate(a.base + 5000)
  await a.dispatch(a.base + 5000)
  expect(a.received).toHaveLength(1)
  expect(await a.deliveries()).toMatchObject([{ status: 'sent', attempts: 1 }])
})
