import { expect, it } from 'vitest'
import { render } from '../packages/server/src/render'
import { notificationScenarios } from '../packages/types/src'
import { example } from '../plugins/templates/example'
import { alertFixture } from './helpers/alerts'

it('keeps Chinese grouped notifications inside the plain text byte budget', async () => {
  const a = await alertFixture()
  try {
    await a.rule(await a.policy([await a.channel('group')], { groupSec: 10, language: 'zh' }))
    for (let n = 0; n < 6; n++) await a.monitor('服务'.repeat(50) + n)
    await a.check(a.base, false)
    await a.dispatch(a.base + 10000)
    expect(a.received.length).toBeGreaterThan(1)
    for (const { body } of a.received) {
      expect(body.title).toContain('条事件')
      expect(Buffer.byteLength(body.title + '\n' + body.body)).toBeLessThanOrEqual(2048)
    }
    expect(
      a.received
        .map((r) => r.body.body)
        .join('')
        .match(/故障 ID/g),
    ).toHaveLength(6)
  } finally {
    await a.close()
  }
})

it('previews the six built-in scenarios without enqueuing and keeps custom previews literal', async () => {
  const a = await alertFixture()
  try {
    const preview = (body: unknown) =>
      a.f.api<{ title: string; body: string; format: string }>('/templates/preview', 'POST', body)
    const expected = {
      down: ['🔴 [严重] Checkout API · 故障', '首次告警 · 服务故障'],
      degraded: ['⚠️ [警告] Checkout API · 降级', '响应耗时 2400 ms，超过阈值 1500 ms'],
      reminder: ['🔔 [严重] Checkout API · 故障', '持续提醒 · 服务故障'],
      escalation: ['🚨 [严重] Checkout API · 故障', '升级告警 · 服务故障'],
      recovery: ['✅ [严重] Checkout API · 已恢复', '恢复时间 · 2026-04-16 08:12:00 UTC'],
      resolved: ['📝 [严重] Checkout API · 已手动解决', '故障已手动解决，服务恢复情况未经确认'],
    }
    for (const scenario of notificationScenarios) {
      const output = await preview({ template: null, scenario, language: 'zh' })
      expect(output.format).toBe('text')
      const [title, detail] = expected[scenario]
      expect(output.title).toBe(title)
      expect(output.body).toContain(detail)
      expect(output.body).toContain('开始时间 · 2026-04-16 08:00:00 UTC')
      expect(output.body).toContain('故障 ID · example-001')
    }
    const defaultMessage = await preview({ template: null })
    expect(defaultMessage.title).toBe('🔴 [Critical] Checkout API · DOWN')
    expect(defaultMessage.body).toContain('Unexpected HTTP status (503)')
    const template = {
      name: 'Preview',
      title: '{{monitor.name}} {{status}}',
      body: '{{kind}} · {{message}} · {{failures}}',
      format: 'markdown',
    }
    expect(await preview({ template, language: 'zh', scenario: 'resolved' })).toEqual({
      title: 'Checkout API RESOLVED',
      body: 'resolved · Incident manually resolved · 12',
      format: 'markdown',
    })
    expect(await preview({ template, variables: { message: '{{kind}}' } })).toMatchObject({
      body: '‹kind› · {{kind}} · ‹failures›',
    })
    for (const input of [
      { template: null, language: 'fr' },
      { template: null, scenario: 'unknown' },
      { template: { ...template, body: '{{builtIn.reason}}' } },
    ])
      expect((await a.f.request('/templates/preview', 'POST', input)).status).toBe(400)
    expect(await a.deliveries()).toEqual([])
  } finally {
    await a.close()
  }
})

it('distinguishes reminders and escalation, keeping the last abnormal sample on recovery', async () => {
  const a = await alertFixture()
  try {
    const p = await a.policy([await a.channel('oncall')], {
      repeatSec: 5,
      escalations: [{ afterSec: 10, channelIds: [await a.channel('lead')] }],
    })
    await a.monitor('API', { policyId: p.id })
    const service = a.f.app.ctx.get('monitors')!
    const check = async (offset: number, code: number) => {
      const at = a.base + offset
      const [job] = await service.claim(1, at)
      const ok = code === 200
      await service.finish(
        job,
        { ok, code, message: ok ? 'HTTP check passed' : 'Unexpected HTTP status' },
        1,
        at,
      )
      await a.f.app.ctx.get('incidents')!.drain()
      await a.evaluate(at)
      await a.dispatch(at)
    }
    await check(0, 502)
    const [incident] = await a.issues()
    expect(a.received[0].body).toMatchObject({
      title: '🔴 [Critical] API · DOWN',
      severity: 'Critical',
      format: 'text',
    })
    expect(a.received[0].body.body).toContain('Reason · Unexpected HTTP status (502)')
    expect(a.received[0].body.body).toContain('1 consecutive failed check\n')
    await a.f.api('/incidents/' + incident.id + '/notes', 'POST', { text: 'internal note' })
    await check(5000, 503)
    expect(a.received[1].body.title).toBe('🔔 [Critical] API · DOWN')
    expect(a.received[1].body.body).toContain('Reminder · Service down')
    expect(a.received[1].body.body).toContain('2 consecutive failed checks')
    await a.evaluate(a.base + 10000)
    await a.dispatch(a.base + 10000)
    expect(a.received.find((r) => r.path === '/lead')?.body.body).toContain('Escalation · Service down')
    await check(12000, 200)
    const utc = (at: number) => new Date(at).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'
    for (const receipt of a.received.slice(-2)) {
      expect(receipt.body.title).toBe('✅ [Critical] API · UP')
      expect(receipt.body.body).toContain('Service recovered')
      expect(receipt.body.body).toContain('Last issue · Unexpected HTTP status (503)')
      expect(receipt.body.body).toContain('Duration 0m 12s · 2 consecutive failed checks')
      expect(receipt.body.body).toContain('Started · ' + utc(a.base))
      expect(receipt.body.body).toContain('Recovered · ' + utc(a.base + 12000))
      expect(receipt.body.body).toContain(incident.id)
    }
    expect(JSON.stringify(a.received)).not.toMatch(/internal note|sensitive-token|127\.0\.0\.1|\/check/)
  } finally {
    await a.close()
  }
})

it('uses the selected language for slow probes while preserving custom template semantics', async () => {
  const a = await alertFixture()
  try {
    const template = await a.f.api<{ id: string }>('/templates', 'POST', {
      name: 'Literal',
      title: '{{kind}} {{status}}',
      body: '{{message}} · {{failures}}',
    })
    const builtin = await a.policy([await a.channel('builtin')], { language: 'zh' })
    const custom = await a.policy([await a.channel('custom')], {
      language: 'zh',
      templateId: template.id,
    })
    for (const policy of [builtin, custom]) await a.rule(policy, { statuses: ['DEGRADED'] })
    await a.monitor('搜索', { responseThresholdMs: 10, severity: 'Warning' })
    await a.check(a.base, true)
    await a.dispatch(a.base)
    const delivered = (path: string) => a.received.filter((r) => r.path === path).map((r) => r.body)
    expect(delivered('/builtin')[0]).toMatchObject({
      title: '⚠️ [警告] 搜索 · 降级',
      severity: 'Warning',
    })
    expect(delivered('/builtin')[0].body).toContain('响应耗时 40 ms，超过阈值 10 ms')
    expect(delivered('/builtin')[0].body).toContain('连续降级 1 次')
    expect(delivered('/custom')[0]).toMatchObject({ title: 'initial DEGRADED', body: 'OK · 1' })
    const [issue] = await a.issues()
    await a.f.api('/incidents/' + issue.id + '/resolve', 'POST', {})
    await a.evaluate(a.base + 1)
    await a.dispatch(a.base + 1)
    expect(delivered('/builtin')[1].title).toBe('📝 [警告] 搜索 · 已手动解决')
    expect(delivered('/builtin')[1].body).toContain('服务恢复情况未经确认')
    expect(delivered('/builtin')[1].body).not.toMatch(/服务已恢复|admin/)
    expect(delivered('/custom')[1]).toMatchObject({
      title: 'resolved RESOLVED',
      body: 'Incident manually resolved · 1',
    })
    expect(
      (await a.f.request('/policies/' + builtin.id, 'PUT', { ...builtin, language: 'fr' })).status,
    ).toBe(400)
  } finally {
    await a.close()
  }
})

it('falls back to a Chinese plain text alert when a custom title overflows', async () => {
  const a = await alertFixture()
  try {
    const template = await a.f.api<{ id: string }>('/templates', 'POST', {
      name: 'Too long at runtime',
      title: '{{message}}'.repeat(5),
      body: 'private draft',
      format: 'markdown',
    })
    const p = await a.policy([await a.channel('oncall')], { language: 'zh', templateId: template.id })
    await a.monitor('入口', { policyId: p.id })
    const service = a.f.app.ctx.get('monitors')!
    const [job] = await service.claim(1, a.base)
    await service.finish(job, { ok: false, message: '错'.repeat(512) }, 1, a.base)
    await a.f.app.ctx.get('incidents')!.drain()
    await a.evaluate(a.base)
    await a.dispatch(a.base)
    expect(a.received[0].body).toMatchObject({ title: '🔴 [严重] 入口 · 故障', format: 'text' })
    expect(a.received[0].body.body).toContain('连续失败 1 次')
    expect(a.received[0].body.body).not.toContain('private draft')
  } finally {
    await a.close()
  }
})

it('bounds multiline probe text without splitting Unicode or losing incident details', () => {
  const vars = example('recovery', 'zh')
  vars['monitor.name'] = '服'.repeat(120)
  vars.builtIn!.reason = '首行\n{{message}}\r\n' + '🚨'.repeat(500)
  const { title, body } = render(null, vars)
  expect(Buffer.byteLength(title + '\n' + body)).toBeLessThanOrEqual(2048)
  expect(body).toContain('首行 {{message}} 🚨')
  expect(body).toContain('🚨…\n')
  expect(body).not.toMatch(/\p{Surrogate}/u)
  expect(body).toContain('故障 ID · example-001')
  const tls = example('degraded', 'en')
  tls.builtIn!.reason = 'Certificate expires soon'
  tls.builtIn!.certificateDays = 3
  expect(render(null, tls).body).toContain('Certificate expires soon (3d remaining)')
})
