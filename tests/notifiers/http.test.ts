import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Config, Network, SendInput } from '@pulse/sdk'
import { configs, input, message, provider, type Channel } from './fixtures'

type HttpChannel = Exclude<Channel, 'email'>
const receipts = {
  telegram: { ok: true, result: { message_id: 17 } },
  discord: { id: '123456789012345678', type: 0 },
  webhook: { success: true },
  bark: { code: 200, message: 'success' },
  ntfy: { id: 'n8hrZxe9ZLnc', event: 'message', topic: configs.ntfy.topic },
  gotify: { id: 42, appid: 9 },
  feishu: { code: 0, StatusCode: 0, msg: 'success' },
  wecom: { errcode: 0, errmsg: 'ok' },
  dingtalk: { errcode: 0, errmsg: 'ok' },
} satisfies Record<HttpChannel, Config>
const rejections = {
  telegram: { ok: false, error_code: 403 },
  discord: { code: 10015 },
  webhook: { success: false },
  bark: { code: 400 },
  ntfy: { code: 40001, http: 400 },
  gotify: { error: 'Bad Request', errorCode: 400 },
  feishu: { code: 19024, StatusCode: 0 },
  wecom: { errcode: 45009 },
  dingtalk: { errcode: 310000 },
} satisfies Record<HttpChannel, Config>
const ids = Object.keys(receipts) as HttpChannel[]

const contradictions: [HttpChannel, Config][] = [
  ['telegram', { error_code: 400 }],
  ['ntfy', { code: 40001 }],
  ['gotify', { errorCode: 400 }],
  ['feishu', { StatusCode: 19024 }],
]

it.each(contradictions)('rejects a contradictory %s response', async (id, overrides) => {
  const data = JSON.stringify({ ...receipts[id], ...overrides })
  await expect(capture(id, data).send()).rejects.toThrow(/reject/i)
})

function capture(id: HttpChannel, body = JSON.stringify(receipts[id]), status = 200) {
  const calls: Array<{ url: string; options: Parameters<Network['request']>[1] }> = []
  const network: Network = {
    ...input(id).network,
    async request(url, options) {
      calls.push({ url, options })
      return { status, body, headers: {} }
    },
  }
  return {
    calls,
    send: (overrides: Partial<SendInput> = {}) =>
      provider(id).send(input(id, { network, ...overrides })),
  }
}

async function sent(id: HttpChannel, overrides?: Partial<SendInput>) {
  const transport = capture(id)
  await transport.send(overrides)
  expect(transport.calls).toHaveLength(1)
  const { url, options } = transport.calls[0]
  const headers = new Headers(options.headers)
  expect(options.method).toBe('POST')
  expect(options.signal).toBeInstanceOf(AbortSignal)
  expect(options.maxBytes).toBeGreaterThan(0)
  expect(options.maxBytes).toBeLessThanOrEqual(64 * 1024)
  expect(headers.get('Idempotency-Key')).toBe(message.idempotencyKey)
  expect(headers.get('Content-Type')).toContain('application/json')
  return { url, headers, payload: JSON.parse(options.body!) }
}

describe.each(ids)('%s HTTP delivery', (id) => {
  it('sends once through the approved network with an idempotency key', async () => {
    const { payload } = await sent(id)
    expect(JSON.stringify(payload)).toContain(message.title)
    expect(JSON.stringify(payload)).toContain(message.body)
  })
  it('recognizes a business failure even on HTTP 200, hiding remote details', async () => {
    const details = JSON.stringify({
      ...rejections[id],
      message: 'private-value',
      errmsg: 'private-value',
    })
    const result = capture(id, details).send()
    await expect(result).rejects.toThrow(/reject|refus/i)
    await expect(result).rejects.not.toThrow('private-value')
  })
  it('does not treat a malformed provider response as success', async () => {
    if (id === 'webhook') {
      await expect(capture(id, '', 204).send()).resolves.toBeUndefined()
      return
    }
    for (const bad of ['<html>private-value', 'null', '[]', '{}', '{"code":"private-value"}']) {
      const result = capture(id, bad).send()
      await expect(result).rejects.toThrow(/response|reject/i)
      await expect(result).rejects.not.toThrow('private-value')
    }
  })
  it('rejects redirects, rate limits and server errors without returning the body', async () => {
    for (const status of [302, 429, 503]) {
      const result = capture(id, 'private-value', status).send()
      await expect(result).rejects.toThrow('HTTP ' + status)
      await expect(result).rejects.not.toThrow('private-value')
    }
  })
  it('sanitizes network errors containing request credentials', async () => {
    const network = input(id).network
    network.request = async (url) => {
      throw new Error('private-value ' + url)
    }
    const result = provider(id).send(input(id, { network }))
    await expect(result).rejects.toThrow(/network|connect|request/i)
    await expect(result).rejects.not.toThrow(/private-value|https?:/)
  })
  it('passes cancellation through to the network', async () => {
    const controller = new AbortController()
    const network = input(id).network
    network.request = async (_url, { signal }) => {
      controller.abort(new Error('private-value'))
      signal.throwIfAborted()
      return { status: 200, body: JSON.stringify(receipts[id]), headers: {} }
    }
    const result = provider(id).send(input(id, { signal: controller.signal, network }))
    await expect(result).rejects.toThrow(/cancel|abort/i)
    await expect(result).rejects.not.toThrow(/private-value/)
  })
})

const combined = '入口服务\nHealth check failed'
const markdown = { ...message, format: 'markdown' as const }

it('uses Telegram sendMessage without interpreting template text or fetching link previews', async () => {
  const { url, payload } = await sent('telegram')
  expect(url).toBe('https://api.telegram.org/bot' + configs.telegram.token + '/sendMessage')
  expect(payload).toEqual({
    chat_id: configs.telegram.chatId,
    text: combined,
    link_preview_options: { is_disabled: true },
  })
})

it('waits for Discord confirmation and suppresses all mentions', async () => {
  const { url, payload } = await sent('discord', { message: markdown })
  expect(url).toBe(configs.discord.url + '?wait=true')
  expect(payload).toEqual({ content: combined, allowed_mentions: { parse: [] } })
})

it('posts only the message contract to a webhook and keeps authentication in the header', async () => {
  const { url, headers, payload } = await sent('webhook', { message: markdown })
  expect(url).toBe(configs.webhook.url)
  expect(headers.get('Authorization')).toBe('Bearer test-token')
  expect(payload).toEqual(markdown)
  const anonymous = await sent('webhook', { config: { url: 'http://receiver.example.test/hook' } })
  expect(anonymous.headers.has('Authorization')).toBe(false)
})

it('uses Bark v2 JSON, keeping device keys out of the URL', async () => {
  const { url, payload } = await sent('bark')
  expect(url).toBe('https://api.day.app/push')
  expect(payload).toMatchObject({
    title: message.title,
    body: message.body,
    device_key: configs.bark.deviceKey,
  })
})

it('uses the ntfy JSON root, bearer auth and a stable valid sequence ID', async () => {
  const { url, headers, payload } = await sent('ntfy', { message: markdown })
  expect(url).toBe('https://ntfy.sh/')
  expect(headers.get('Authorization')).toBe('Bearer test-token')
  expect(payload).toMatchObject({
    topic: configs.ntfy.topic,
    title: message.title,
    message: message.body,
    markdown: true,
    sequence_id: '058a427ca8d2787735636ec7621804d62472d1581a12969f7de7ac0d87f31e31',
  })
})

it('uses the supplied Gotify base path, application key header and client markdown setting', async () => {
  const { url, headers, payload } = await sent('gotify', { message: markdown })
  expect(url).toBe('https://gotify.example.test/prefix/message')
  expect(headers.get('X-Gotify-Key')).toBe('test-token')
  expect(payload).toMatchObject({
    title: message.title,
    message: message.body,
    extras: { 'client::display': { contentType: 'text/markdown' } },
  })
})

it('posts text to Feishu and recognizes its older acknowledgement', async () => {
  const { url, payload } = await sent('feishu')
  expect(url).toBe(configs.feishu.url)
  expect(payload).toEqual({ msg_type: 'text', content: { text: combined } })
  await expect(capture('feishu', '{"StatusCode":0}').send()).resolves.toBeUndefined()
})

it('counts UTF-8 and JSON escapes against the complete Feishu request limit', async () => {
  const base = { msg_type: 'text', content: { text: '入口服务\n"文' } }
  const remaining = 20 * 1024 - Buffer.byteLength(JSON.stringify(base))
  const body = '"文' + 'x'.repeat(remaining)
  const transport = capture('feishu')
  await transport.send({ message: { ...message, body } })
  expect(Buffer.byteLength(transport.calls[0].options.body!)).toBe(20 * 1024)
  await expect(transport.send({ message: { ...message, body: body + '!' } })).rejects.toThrow(
    /size limit/,
  )
  expect(transport.calls).toHaveLength(1)
})

it('preserves a Discord thread while requiring a delivery acknowledgement', async () => {
  const url = configs.discord.url + '?thread_id=123456789012345678'
  expect((await sent('discord', { config: { url } })).url).toBe(url + '&wait=true')
})

it('uses the requested WeCom and DingTalk format', async () => {
  for (const id of ['wecom', 'dingtalk'] as const) {
    const { url, payload } = await sent(id)
    expect(url).toBe(configs[id].url)
    expect(payload).toEqual({ msgtype: 'text', text: { content: combined } })
  }
  expect((await sent('wecom', { message: markdown })).payload).toEqual({
    msgtype: 'markdown',
    markdown: { content: combined },
  })
  expect((await sent('dingtalk', { message: markdown })).payload).toEqual({
    msgtype: 'markdown',
    markdown: { title: message.title, text: combined },
  })
})

afterEach(() => vi.restoreAllMocks())

it('uses the provider-specific timestamp units and signing formats for signed robots', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(1700000000000)
  const secret = 'test-only-signing-key'
  const feishu = await sent('feishu', { config: { ...configs.feishu, secret } })
  expect(feishu.payload).toMatchObject({
    timestamp: '1700000000',
    sign: '/UxnfjmJ5zvZJHtIRhvFa4yC2rsQr4XgPWg4WMi3jrs=',
  })
  const ding = await sent('dingtalk', { config: { ...configs.dingtalk, secret } })
  const query = new URL(ding.url).searchParams
  expect(query.get('access_token')).toBe('not-a-real-access-token')
  expect(query.get('timestamp')).toBe('1700000000000')
  expect(query.get('sign')).toBe('Q4iRQqOxotkKpeyL2XsaJV7rrkA1SbgOTrYNOI4bSMU=')
  expect(JSON.stringify([feishu, ding])).not.toContain(secret)
})
