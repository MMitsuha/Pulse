import { it, expect, onTestFinished, vi } from 'vitest'
import { alertFixture } from './helpers/alerts'

it('measures the whole failure streak and actual first delivery separately from detection', async () => {
  const a = await alertFixture()
  onTestFinished(a.close)
  await a.rule(await a.policy([await a.channel('timing')]))
  await a.monitor('late', { failureThreshold: 2 })
  await a.check(a.base, false)
  await a.check(a.base + 5000, false)
  await a.dispatch(a.base + 5000)
  const [issue] = await a.issues()
  expect(issue).toMatchObject({
    firstFailureAt: a.base,
    startedAt: a.base + 5000,
    notifiedAt: a.base + 5000,
  })
  expect(a.received[0].body.body).toContain('Duration 0m 5s')
  await a.check(a.base + 10000, true)
  const clock = vi.spyOn(Date, 'now').mockReturnValue(a.base + 21000)
  onTestFinished(() => clock.mockRestore())
  expect(await a.f.api('/incidents/metrics')).toMatchObject({
    mttdMs: 5000,
    mttrMs: 10000,
    autoRecoveryRate: 100,
  })
  // An ongoing open incident must not reduce the auto-recovery rate of resolved incidents.
  await a.check(a.base + 15000, false)
  await a.check(a.base + 20000, false)
  const [openIssue] = await a.issues()
  await a.f.api('/incidents/' + openIssue.id + '/acknowledge', 'POST', {})
  expect(await a.f.api('/incidents/metrics')).toMatchObject({
    total: 2,
    ackRate: 50,
    autoRecoveryRate: 100,
  })
})
it('persists flapping as an overlay and clears it only after a stable observation', async () => {
  const a = await alertFixture()
  onTestFinished(a.close)
  const id = await a.monitor('unstable', {
    flap: { windowSec: 120, changes: 3, stableSec: 15, suppress: true },
  })
  for (let n = 0; n < 4; n++) await a.check(a.base + n * 5000, n % 2 === 0)
  const path = '/monitors/' + id
  expect(await a.f.api(path)).toMatchObject({ status: 'DOWN', flapping: true, transitions: 3 })
  await a.check(a.base + 20000, false)
  expect(await a.f.api(path)).toMatchObject({ flapping: true })
  await a.check(a.base + 30000, false)
  expect(await a.f.api(path)).toMatchObject({ flapping: false, status: 'DOWN' })
})
it('notifies once when flapping starts on an even flip, suppresses repeats, and sends recovery only after stabilizing', async () => {
  const a = await alertFixture()
  onTestFinished(a.close)
  await a.rule(await a.policy([await a.channel('chat')]))
  const id = await a.monitor('edge', {
    flap: { windowSec: 300, changes: 4, stableSec: 20, suppress: true },
  })
  // Establish initial UP state (PENDING -> UP does not count as a tracked flip).
  await a.check(a.base, true)
  // Flip 1 (DOWN), Flip 2 (UP), Flip 3 (DOWN), Flip 4 (UP -> triggers flapping).
  await a.check(a.base + 5000, false)
  await a.dispatch(a.base + 5000)
  await a.check(a.base + 10000, true)
  await a.dispatch(a.base + 10000)
  await a.check(a.base + 15000, false)
  await a.dispatch(a.base + 15000)
  await a.check(a.base + 20000, true)
  await a.dispatch(a.base + 20000)
  // Flip 4 happened on recovery, so recovery for incident #2 is held while flapping.
  expect(a.received.map((r) => r.body.title)).toEqual([
    '🔴 [Critical] edge · DOWN',
    '✅ [Critical] edge · UP',
    '🔴 [Critical] edge · DOWN',
  ])
  // Flip 5 (DOWN): first outage while flapping sends one flapping notice.
  await a.check(a.base + 25000, false)
  await a.dispatch(a.base + 25000)
  expect(a.received).toHaveLength(4)
  expect(a.received[3].body.body).toContain('Service flapping')
  // Flip 6 (UP) and Flip 7 (DOWN) and Flip 8 (UP): suppressed while still flapping.
  await a.check(a.base + 30000, true)
  await a.dispatch(a.base + 30000)
  await a.check(a.base + 35000, false)
  await a.dispatch(a.base + 35000)
  await a.check(a.base + 40000, true)
  await a.dispatch(a.base + 40000)
  expect(a.received).toHaveLength(4)
  // Stay UP past stableSec (20s): flapping clears and the held recovery delivers once.
  await a.check(a.base + 65000, true)
  await a.evaluate(a.base + 65000)
  await a.dispatch(a.base + 65000)
  expect(await a.f.api('/monitors/' + id)).toMatchObject({ status: 'UP', flapping: false })
  expect(a.received).toHaveLength(5)
  expect(a.received[4].body.title).toBe('✅ [Critical] edge · UP')
})
it('alerts a suppressed outage once the monitor stabilizes in DOWN without sending a stale recovery', async () => {
  const a = await alertFixture()
  onTestFinished(a.close)
  await a.rule(await a.policy([await a.channel('chat')]))
  const id = await a.monitor('stuck', {
    flap: { windowSec: 300, changes: 3, stableSec: 20, suppress: true },
  })
  await a.check(a.base, true)
  // Flip 1 DOWN, Flip 2 UP, Flip 3 DOWN (triggers flapping & sends one flapping alert).
  await a.check(a.base + 5000, false)
  await a.dispatch(a.base + 5000)
  await a.check(a.base + 10000, true)
  await a.dispatch(a.base + 10000)
  await a.check(a.base + 15000, false)
  await a.dispatch(a.base + 15000)
  expect(a.received).toHaveLength(3)
  // Flip 4 UP (held), Flip 5 DOWN (suppressed).
  await a.check(a.base + 20000, true)
  await a.dispatch(a.base + 20000)
  await a.check(a.base + 25000, false)
  await a.dispatch(a.base + 25000)
  expect(a.received).toHaveLength(3)
  // Stay DOWN past stableSec (20s): flapping clears, stale recovery drops, new outage alerts.
  await a.check(a.base + 50000, false)
  await a.evaluate(a.base + 50000)
  await a.dispatch(a.base + 50000)
  expect(await a.f.api('/monitors/' + id)).toMatchObject({ status: 'DOWN', flapping: false })
  expect(a.received.map((r) => r.body.title)).toEqual([
    '🔴 [Critical] stuck · DOWN',
    '✅ [Critical] stuck · UP',
    '🔴 [Critical] stuck · DOWN',
    '🔴 [Critical] stuck · DOWN',
  ])
})
