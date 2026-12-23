import { expect, it } from 'vitest'
import { alertFixture } from './helpers/alerts'

it('isolates expanded templates and preserves successful independent notification rules', async () => {
  const a = await alertFixture()
  try {
    const { id } = await a.f.api<{ id: string }>('/templates', 'POST', {
      name: 'Long',
      title: '{{message}}'.repeat(5),
      body: 'Check',
    })
    await a.rule(await a.policy([await a.channel('one')], { templateId: id }))
    await a.rule(await a.policy([await a.channel('two')]))
    await a.monitor()
    const ctx = a.f.app.ctx
    const service = ctx.get('monitors')!
    const [job] = await service.claim(1, a.base)
    await service.finish(job, { ok: false, message: 'x'.repeat(512) }, 1, a.base)
    await ctx.get('incidents')!.drain()
    await a.evaluate(a.base)
    await a.dispatch(a.base)
    expect(a.received.map((r) => r.path).sort()).toEqual(['/one', '/two'])
    const issue = (await a.issues())[0]
    const detail = await a.f.api<{ history: { kind: string }[] }>('/incidents/' + issue.id)
    expect(detail.history.some((e) => e.kind === 'template_error')).toBe(true)
  } finally {
    await a.close()
  }
})

it('preserves escalation identity when an earlier step is removed', async () => {
  const a = await alertFixture()
  try {
    const first = await a.channel('first'),
      second = await a.channel('second')
    const p = await a.policy([await a.channel('primary')], {
      escalations: [
        { afterSec: 10, channelIds: [first] },
        { afterSec: 20, channelIds: [second] },
      ],
    })
    await a.rule(p)
    await a.monitor()
    await a.check(a.base, false)
    await a.dispatch(a.base)
    await a.evaluate(a.base + 10000)
    await a.dispatch(a.base + 10000)
    await a.f.api('/policies/' + p.id, 'PUT', { ...p, escalations: [p.escalations[1]] })
    await a.evaluate(a.base + 20000)
    await a.dispatch(a.base + 20000)
    expect(a.received.map((r) => r.path)).toEqual(['/primary', '/first', '/second'])
  } finally {
    await a.close()
  }
})

it('delays a grouped first message across a scheduled maintenance window without consuming attempts', async () => {
  const a = await alertFixture()
  try {
    await a.rule(await a.policy([await a.channel('chat')], { groupSec: 10 }))
    await a.monitor('API', {
      windows: [{ title: 'Work', startsAt: a.base + 5000, endsAt: a.base + 20000 }],
    })
    await a.check(a.base, false)
    const service = a.f.app.ctx.get('monitors')!
    expect(await service.claim(1, a.base + 5000)).toHaveLength(0)
    await a.dispatch(a.base + 10000)
    expect((await a.deliveries())[0]).toMatchObject({ status: 'pending', attempts: 0 })
    await a.check(a.base + 20000, false)
    await a.dispatch(a.base + 20001)
    expect(a.received.map((r) => r.path)).toEqual(['/chat'])
  } finally {
    await a.close()
  }
})
