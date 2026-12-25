import { it, expect, vi, onTestFinished } from 'vitest'
import { alertFixture } from './helpers/alerts'
import { credentials } from './helpers/app'

async function setup(
  mode = 'edit',
  options: {
    extraBindings?: Record<string, string>
    onRequest?: (
      method: string,
      body: Record<string, unknown>,
    ) => { status: number; body: string } | undefined
  } = {},
) {
  const a = await alertFixture()
  onTestFinished(a.close)
  const { user } = await a.f.api<{ user: { id: string } }>('/session')
  const chatId = '-100987654'
  const webhookSecret = 'example-test-not-real-webhook-1234'
  const config = {
    token: '123456:fake-bot-token-from-test-fixture',
    chatId,
    mode,
    webhookSecret,
    consoleUrl: 'https://example.test',
    bindings: { '1234': user.id, ...options.extraBindings },
  }
  const { id } = await a.f.api<{ id: string }>('/channels', 'POST', {
    name: 'TG',
    provider: 'telegram',
    config,
  })
  const tg = a.f.app.ctx.get('providers')!.notifiers.get('telegram')!
  const send = tg.send.bind(tg)
  const sent: {
    method: string
    text?: string
    message_id?: number
    reply_markup?: { inline_keyboard: { callback_data: string }[][] }
  }[] = []
  let nextId = 19
  vi.spyOn(tg, 'send').mockImplementation((input) =>
    send({
      ...input,
      network: {
        ...input.network,
        async request(url, opts) {
          const body = JSON.parse(opts.body!)
          const method = url.split('/').at(-1)!
          const messageId = body.message_id ?? (method === 'sendMessage' ? nextId++ : undefined)
          sent.push({ method, ...body, message_id: messageId })
          const override = options.onRequest?.(method, body)
          if (override) return { ...override, headers: {} }
          return {
            status: 200,
            headers: {},
            body: JSON.stringify(
              method === 'deleteMessage'
                ? { ok: true, result: true }
                : { ok: true, result: { message_id: messageId } },
            ),
          }
        },
      },
    }),
  )
  await a.rule(await a.policy([id], { repeatSec: 5 }))
  await a.monitor('Site')
  await a.check(a.base, false)
  await a.dispatch(a.base)
  const [issue] = await a.issues()
  const post = (update: unknown) =>
    a.f.api('/telegram/' + id, 'POST', update, { 'x-telegram-bot-api-secret-token': webhookSecret })
  const callback = (action: string, n: number, who = 1234, chat = Number(chatId), messageId = 19) => ({
    update_id: n,
    callback_query: {
      id: String(n),
      from: { id: who },
      message: { chat: { id: chat }, message_id: messageId },
      data: action + ':' + issue.id,
    },
  })
  return { a, id, issue, sent, post, callback }
}
it.each(['edit', 'both', 'new', 'delete', 'replace'])(
  'updates the bound Telegram original and applies recovery mode %s',
  async (mode) => {
    const { a, sent } = await setup(mode)
    expect(
      sent[0].reply_markup?.inline_keyboard.flat().some((b) => b.callback_data?.startsWith('ack:')),
    ).toBe(true)
    await a.check(a.base + 5000, false)
    await a.dispatch(a.base + 5000)
    await a.check(a.base + 10000, true)
    await a.dispatch(a.base + 10000)
    expect(sent.map((r) => r.method)).toEqual(
      mode === 'new'
        ? ['sendMessage', 'sendMessage', 'sendMessage']
        : mode === 'delete'
          ? ['sendMessage', 'editMessageText', 'deleteMessage']
          : mode === 'replace'
            ? ['sendMessage', 'editMessageText', 'deleteMessage', 'sendMessage']
            : [
                'sendMessage',
                'editMessageText',
                'editMessageText',
                ...(mode === 'both' ? ['sendMessage'] : []),
              ],
    )
    if (mode !== 'new') expect(sent[1].message_id).toBe(19)
    if (mode === 'delete' || mode === 'replace') expect(sent[2].message_id).toBe(19)
    if (mode !== 'delete') expect(sent.at(-1)?.text).toContain('Service recovered')
  },
)
it('removes deleted message bindings on recovery and falls back to editing when Telegram rejects deletion', async () => {
  const { a, post, callback } = await setup('delete')
  await a.check(a.base + 10000, true)
  await a.dispatch(a.base + 10000)
  // Message #19 was deleted on recovery, so its binding is removed.
  expect(await post(callback('status', 30))).toMatchObject({ ignored: true })

  const fallback = await setup('delete', {
    onRequest: (method) =>
      method === 'deleteMessage'
        ? {
            status: 400,
            body: JSON.stringify({
              ok: false,
              error_code: 400,
              description: "Bad Request: message can't be deleted for everyone",
            }),
          }
        : undefined,
  })
  await fallback.a.check(fallback.a.base + 10000, true)
  await fallback.a.dispatch(fallback.a.base + 10000)
  expect(fallback.sent.map((r) => r.method)).toEqual(['sendMessage', 'deleteMessage', 'editMessageText'])
  expect(fallback.sent[2].text).toContain('Service recovered')
})
it('keeps both edited and separate recovery messages interactive in both mode and enforces viewer permissions', async () => {
  const { a, id, sent, post, callback } = await setup('both')
  const viewer = await a.f.api<{ id: string }>('/users', 'POST', {
    ...credentials,
    username: 'readonly',
    role: 'viewer',
  })
  const { user } = await a.f.api<{ user: { id: string } }>('/session')
  await a.f.api('/channels/' + id, 'PUT', {
    name: 'TG',
    provider: 'telegram',
    config: {
      chatId: '-100987654',
      mode: 'both',
      consoleUrl: 'https://example.test',
      bindings: { '1234': user.id, '5678': viewer.id },
    },
  })
  // Viewer can read status and upstreams, but cannot acknowledge or mute.
  expect(await post(callback('status', 10, 5678))).toMatchObject({
    method: 'answerCallbackQuery',
    text: expect.stringContaining('Site'),
  })
  expect(await post(callback('upstream', 11, 5678))).toMatchObject({
    method: 'answerCallbackQuery',
    text: expect.stringContaining('No upstreams'),
  })
  expect(await post(callback('ack', 12, 5678))).toMatchObject({ ignored: true })
  // Recover in 'both' mode: original #19 is edited and separate #20 is sent.
  await a.check(a.base + 10000, true)
  await a.dispatch(a.base + 10000)
  expect(sent.map((r) => [r.method, r.message_id])).toEqual([
    ['sendMessage', 19],
    ['editMessageText', 19],
    ['sendMessage', 20],
  ])
  // Both #19 and #20 remain bound for callbacks.
  expect(await post(callback('status', 13, 1234, -100987654, 19))).toMatchObject({
    method: 'answerCallbackQuery',
    text: expect.stringContaining('UP'),
  })
  expect(await post(callback('status', 14, 1234, -100987654, 20))).toMatchObject({
    method: 'answerCallbackQuery',
    text: expect.stringContaining('UP'),
  })
})
it('authorizes callback chat, sender and message, audits actions and consumes a reply once', async () => {
  const { a, id, issue, post, callback } = await setup()
  expect((await a.f.request('/telegram/' + id, 'POST', callback('ack', 1))).status).toBe(403)
  for (const bad of [callback('ack', 2, 99), callback('ack', 3, 1234, 99)])
    expect(await post(bad)).toMatchObject({ ignored: true })
  expect((await a.issues())[0].status).toBe('open')
  await post(callback('mute', 4))
  expect((await a.issues())[0].mutedUntil).toBeGreaterThan(Date.now())
  const note = {
    update_id: 5,
    message: {
      from: { id: 1234 },
      chat: { id: -100987654 },
      reply_to_message: { message_id: 19 },
      text: '/note Working on this',
    },
  }
  await post(note)
  await post(note)
  await post(callback('ack', 6))
  expect(await a.f.api('/incidents/' + issue.id)).toMatchObject({
    status: 'acknowledged',
    acknowledgedBy: 'admin',
  })
  const { history } = await a.f.api<{ history: { kind: string }[] }>('/incidents/' + issue.id)
  expect(history.filter((e) => e.kind === 'note')).toHaveLength(1)
  expect(JSON.stringify(await a.f.api('/audit'))).toContain('telegram.ack')
})
