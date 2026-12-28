import { expect, it } from 'vitest'
import { parseFields } from '../../packages/sdk/src'
import { alertFixture } from '../helpers/alerts'
import { configs, input, provider, type Channel } from './fixtures'

it.each([
  ['email', 'port', 587.5],
  ['gotify', 'priority', 4.5],
  ['ntfy', 'priority', 2.5],
] as const)('rejects fractional %s %s during field validation', (id, field, value) => {
  const config = { ...configs[id], [field]: value }
  expect(() => parseFields(provider(id).fields, config)).toThrow(
    expect.objectContaining({ code: 'invalid_field', field }),
  )
})

it('identifies the missing SMTP username when only a password is supplied', () => {
  expect(() => provider('email').validate({ ...configs.email, user: '' })).toThrow(
    expect.objectContaining({ code: 'invalid_field', field: 'user' }),
  )
})

function receive(id: Exclude<Channel, 'email'>, body: string) {
  const data = input(id)
  data.network.request = async () => ({ status: 200, body, headers: {} })
  return provider(id).send(data)
}

it.each([
  ['telegram', { ok: true }],
  ['telegram', { ok: true, result: { message_id: 'invalid' } }],
  ['discord', { id: '0' }],
  ['discord', { id: '123456789012345678901' }],
  ['ntfy', { id: ' ', event: 'message', topic: configs.ntfy.topic }],
  ['ntfy', { id: 'n8hrZxe9ZLnc', event: 'message', topic: 'other-topic' }],
] as const)(
  'rejects a %s receipt without a valid message confirmation (case %#)',
  async (id, receipt) => {
    await expect(receive(id, JSON.stringify(receipt))).rejects.toThrow(/reject|response/i)
  },
)

it('recognizes a webhook rejection even when its JSON starts with a UTF-8 BOM', async () => {
  await expect(receive('webhook', '\uFEFF{"success":false,"code":42}')).rejects.toThrow(/reject.*42/i)
})

it('accepts a successful UTF-8 BOM-prefixed provider receipt', async () => {
  await expect(receive('wecom', '\uFEFF{"errcode":0}')).resolves.toBeUndefined()
})

it('falls back to the built-in alert if a template expands to whitespace only', async () => {
  const a = await alertFixture()
  try {
    const { id } = await a.f.api<{ id: string }>('/templates', 'POST', {
      name: 'Summary',
      title: '{{message}}',
      body: '{{message}}',
    })
    await a.rule(await a.policy([await a.channel('empty')], { templateId: id }))
    await a.monitor('API')
    const ctx = a.f.app.ctx
    const service = ctx.get('monitors')!
    const [job] = await service.claim(1, a.base)
    await service.finish(job, { ok: false, message: ' ' }, 1, a.base)
    await ctx.get('incidents')!.drain()
    await a.evaluate(a.base)
    await a.dispatch(a.base)
    expect(a.received).toMatchObject([{ body: { title: '🔴 [Critical] API · DOWN' } }])
  } finally {
    await a.close()
  }
})

it('checks that the channel is still enabled in the test delivery transaction', async () => {
  const a = await alertFixture()
  try {
    const id = await a.channel('disabled')
    const db = a.f.app.ctx.get('db')!
    const tx = db.tx
    // Simulate a concurrent disable committing just before the enqueue transaction begins.
    db.tx = async (work) => {
      db.tx = tx
      await db.run('UPDATE notification_channels SET enabled=0 WHERE id=?', [id])
      return tx(work)
    }
    const response = await a.f.request('/channels/' + id + '/test', 'POST', {})
    expect(response.status).toBe(409)
    expect(await a.deliveries()).toEqual([])
  } finally {
    await a.close()
  }
})
