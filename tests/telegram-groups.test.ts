import { expect, it, onTestFinished, vi } from 'vitest'
import { alertFixture } from './helpers/alerts'
import { notificationScenarios } from '../packages/types/src'

async function setup(failures = 0) {
  const a = await alertFixture()
  onTestFinished(() => a.close())
  const telegram = a.f.app.ctx.get('providers')!.notifiers.get('telegram')!
  const send = telegram.send.bind(telegram)
  const texts: string[] = []
  // Exercise the actual Telegram encoder while keeping all requests inside the test.
  vi.spyOn(telegram, 'send').mockImplementation((input) =>
    send({
      ...input,
      network: {
        ...input.network,
        async request(_url, options) {
          texts.push(JSON.parse(options.body!).text)
          if (texts.length <= failures) return { status: 503, headers: {}, body: '' }
          return { status: 200, headers: {}, body: '{"ok":true,"result":{"message_id":1}}' }
        },
      },
    }),
  )
  const { id } = await a.f.api<{ id: string }>('/channels', 'POST', {
    name: 'On-call',
    provider: 'telegram',
    config: { token: '123456:fake-bot-token-from-test-fixture', chatId: '-100123456' },
  })
  return { ...a, id, texts }
}

it('shows each group below its own Telegram title, including recovery and resend, without changing webhooks', async () => {
  const a = await setup()
  await a.rule(await a.policy([a.id, await a.channel('other')], { groupSec: 2 }))
  await a.monitor('Gateway', { group: 'multi-region' })
  await a.monitor('Workers', { group: 'Home / Kubernetes' })
  await a.check(a.base, false)
  await a.dispatch(a.base + 2000)
  expect(a.texts).toHaveLength(1)
  const first = a.texts[0]
  expect(first).toContain('🔴 [Critical] Gateway · DOWN\nGroup · multi-region\n')
  expect(first).toContain('🔴 [Critical] Workers · DOWN\nGroup · Home / Kubernetes\n')
  expect(a.received[0].body.body).not.toContain('Group ·')
  const row = (await a.deliveries()).find((d) => d.channelId === a.id)!
  expect(row.title + '\n' + row.body).toBe(first)
  await a.f.api('/deliveries/' + row.id + '/resend', 'POST', {})
  await a.dispatch(a.base + 3000)
  expect(a.texts[1]).toBe(first)
  await a.check(a.base + 5000, true)
  await a.dispatch(a.base + 7000)
  expect(a.texts[2]).toContain('Gateway · UP\nGroup · multi-region\n')
  expect(a.texts[2]).toContain('Workers · UP\nGroup · Home / Kubernetes\n')
})

it('labels ungrouped Telegram alerts in the policy language, including fallback', async () => {
  const a = await setup()
  await a.rule(
    await a.policy([await a.channel('fail')], { language: 'zh', fallbackId: a.id, maxAttempts: 1 }),
  )
  await a.monitor()
  await a.check(a.base, false)
  await a.dispatch(a.base)
  await a.dispatch(a.base + 1)
  expect(a.texts[0]).toContain('🔴 [严重] API · 故障\n分组 · 未分组\n')
  expect(a.received[0].body.body).not.toContain('分组 ·')
})

it('keeps the group on retries but not on a different fallback transport', async () => {
  const a = await setup(2)
  await a.rule(await a.policy([a.id], { maxAttempts: 2, fallbackId: await a.channel('backup') }))
  await a.monitor('API', { group: 'Platform' })
  await a.check(a.base, false)
  await a.dispatch(a.base)
  await a.dispatch(a.base + 2000)
  await a.dispatch(a.base + 2001)
  expect(a.texts[0]).toContain('Group · Platform')
  expect(a.texts[1]).toBe(a.texts[0])
  expect(a.received).toHaveLength(1)
  expect(a.received[0].body.body).not.toContain('Platform')
})

it('keeps the group when a broken custom template falls back to the built-in alert', async () => {
  const a = await setup()
  const { id } = await a.f.api<{ id: string }>('/templates', 'POST', {
    name: 'Overflow',
    title: '{{monitor.group}}' + '{{message}}'.repeat(5),
    body: 'custom body',
  })
  await a.rule(await a.policy([a.id], { templateId: id, language: 'zh' }))
  await a.monitor('API', { group: '华东' })
  const jobs = a.f.app.ctx.get('monitors')!
  const [job] = await jobs.claim(1, a.base)
  await jobs.finish(job, { ok: false, message: 'X'.repeat(512) }, 1, a.base)
  await a.f.app.ctx.get('incidents')!.drain()
  await a.evaluate(a.base)
  await a.dispatch(a.base)
  expect(a.texts[0]).toContain('🔴 [严重] API · 故障\n分组 · 华东\n首次告警')
})

it.each([true, false])(
  'formats custom Telegram templates only once (explicit field: %s)',
  async (explicit) => {
    const a = await setup()
    const { id } = await a.f.api<{ id: string }>('/templates', 'POST', {
      name: 'Alert',
      title: explicit ? '{{ monitor.group }} / {{monitor.name}}' : '{{monitor.name}}',
      body: '{{status}}',
    })
    await a.rule(await a.policy([a.id], { templateId: id, language: 'zh' }))
    await a.monitor('API', { group: '生产\n华东' })
    await a.check(a.base, false)
    await a.dispatch(a.base)
    expect(a.texts).toEqual([explicit ? '生产 华东 / API\nDOWN' : 'API\n分组 · 生产 华东\nDOWN'])
  },
)

it('previews the same Telegram group line for all built-in scenarios and custom templates', async () => {
  const a = await setup()
  const preview = (body: unknown) => a.f.api<{ body: string }>('/templates/preview', 'POST', body)
  for (const scenario of notificationScenarios) {
    const input = { template: null, scenario, language: 'zh' }
    const base = await preview(input)
    const telegram = await preview({ ...input, provider: 'telegram' })
    expect(telegram.body).toBe('分组 · Production\n' + base.body)
  }
  const template = { name: 'Example', title: 'API', body: '{{message}}' }
  const input = {
    template,
    provider: 'telegram',
    variables: { 'monitor.group': 'Ops / EU', message: 'timeout' },
  }
  expect((await preview(input)).body).toBe('Group · Ops / EU\ntimeout')
  expect(
    (await preview({ ...input, template: { ...template, body: '{{monitor.group}} / {{message}}' } }))
      .body,
  ).toBe('Ops / EU / timeout')
  expect(await a.deliveries()).toEqual([])
})

it('retains the group snapshot when the monitor moves while a batch waits', async () => {
  const a = await setup()
  await a.rule(await a.policy([a.id], { groupSec: 10 }))
  const id = await a.monitor('Edge', { group: 'Original' })
  await a.check(a.base, false)
  const path = '/monitors/' + id
  const m = await a.f.api(path)
  await a.f.api(path, 'PUT', { ...m, group: 'Renamed' })
  await a.dispatch(a.base + 10000)
  expect(a.texts[0]).toContain('Group · Original')
  expect(a.texts[0]).not.toContain('Renamed')
})

it('keeps a previously valid custom notification deliverable at the Telegram length limit', async () => {
  const a = await setup()
  const { id } = await a.f.api<{ id: string }>('/templates', 'POST', {
    name: 'Long',
    title: 'A',
    body: '📍'.repeat(200) + 'x'.repeat(3894),
  })
  await a.rule(await a.policy([a.id], { templateId: id }))
  await a.monitor('API', { group: '📍'.repeat(40) })
  await a.check(a.base, false)
  await a.dispatch(a.base)
  expect(Array.from(a.texts[0])).toHaveLength(4096)
  expect(a.texts[0]).toContain('Group · ' + '📍'.repeat(40))
  expect(a.texts[0]).toMatch(/…$/)
})
