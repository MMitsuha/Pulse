import { expect, it } from 'vitest'
import { configs, input, message, provider, type Channel } from './fixtures'
import type { Config } from '@pulse/sdk'

const invalid: [Channel, Config][] = [
  ['telegram', { token: '123:bad/token' }],
  ['telegram', { chatId: '0' }],
  ['telegram', { chatId: '@bad name' }],
  ['telegram', { chatId: '-9007199254740992' }],
  ['discord', { url: 'https://discord.com.invalid/api/webhooks/1/token' }],
  ['discord', { url: 'https://discord.com/api/webhooks/12345' }],
  ['discord', { url: configs.discord.url + '?wait=false' }],
  ['email', { host: 'user@smtp.test' }],
  ['email', { host: 'smtp://smtp.test' }],
  ['email', { host: 'host:25' }],
  ['email', { host: 'fe80::1%en0' }],
  ['email', { port: 0 }],
  ['email', { port: 65536 }],
  ['email', { port: 25.5 }],
  ['email', { port: '465' }],
  ['email', { secure: 'false' }],
  ['email', { password: undefined }],
  ['email', { user: undefined }],
  ['email', { from: 'x@example.test\r\ncc: y@example.test' }],
  ['email', { to: 'bad@' }],
  ['email', { to: 'one@example.test,another@example.test' }],
  ['webhook', { url: 'ftp://example.test' }],
  ['webhook', { url: 'https://a:b@example.test' }],
  ['webhook', { url: 'https://example.test#fragment' }],
  ['webhook', { url: 'http:/example.test' }],
  ['webhook', { url: 'https://example.\ntest' }],
  ['webhook', { url: 'http://example.test:0/' }],
  ['webhook', { url: 'https://example..test/' }],
  ['webhook', { url: 'https://@example.test/' }],
  ['webhook', { token: 'x\r\nHeader: private-value' }],
  ['bark', { server: 'https://example.test?token=private-value' }],
  ['bark', { deviceKey: 'bad/key' }],
  ['ntfy', { topic: 'team/ops' }],
  ['ntfy', { topic: 'a'.repeat(65) }],
  ['ntfy', { priority: 6 }],
  ['gotify', { server: 'file:///tmp/message' }],
  ['gotify', { token: 'unusable token' }],
  ['gotify', { priority: -1 }],
  ['gotify', { priority: 5.5 }],
  ['feishu', { url: 'https://open.feishu.cn/other/path' }],
  ['feishu', { url: configs.feishu.url + '?foo=bar' }],
  ['feishu', { secret: 'bad\nkey' }],
  ['wecom', { url: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send' }],
  ['wecom', { url: configs.wecom.url + '&key=other' }],
  ['dingtalk', { url: 'https://oapi.dingtalk.com/robot/send?access_token=' }],
  ['dingtalk', { url: configs.dingtalk.url + '&sign=old' }],
  ['dingtalk', { url: configs.dingtalk.url.replace('https:', 'http:') }],
]
it.each(invalid)('rejects invalid %s settings (case %#)', (id, change) => {
  expect(() => provider(id).validate({ ...configs[id], ...change })).toThrow(
    expect.objectContaining({ status: 400, code: 'invalid_field' }),
  )
})

it('accepts a Telegram username and the upper and lower bounds of optional settings', () => {
  expect(provider('telegram').validate({ ...configs.telegram, chatId: '@pulse_ops' }).chatId).toBe(
    '@pulse_ops',
  )
  for (const priority of [1, 5])
    expect(provider('ntfy').validate({ topic: 'a'.repeat(64), priority }).priority).toBe(priority)
  for (const priority of [0, 10])
    expect(provider('gotify').validate({ ...configs.gotify, priority }).priority).toBe(priority)
  for (const port of [1, 65535])
    expect(provider('email').validate({ ...configs.email, port }).port).toBe(port)
})

it.each(['unsafe\r\nHeader: value', '', 'a'.repeat(256), undefined, null, 42])(
  'fails locally on an invalid idempotency key (case %#)',
  async (idempotencyKey) => {
    let requested = false
    const data = input('webhook', { message: { ...message, idempotencyKey: idempotencyKey as string } })
    data.network.request = async () => {
      requested = true
      return { status: 204, body: '', headers: {} }
    }
    await expect(provider('webhook').send(data)).rejects.toThrow(/idempotency/i)
    expect(requested).toBe(false)
  },
)

it.each([
  { title: '', body: ' ' },
  { title: null },
  { body: 42 },
  { severity: 'private-value' },
  { format: 'private-value' },
])('rejects corrupt queue messages before delivery (case %#)', async (change) => {
  const data = input('webhook', { message: { ...message, ...change } as typeof message })
  let requested = false
  data.network.request = async () => {
    requested = true
    return { status: 204, body: '', headers: {} }
  }
  const result = provider('webhook').send(data)
  await expect(result).rejects.toThrow(/notification/i)
  await expect(result).rejects.not.toThrow(/private-value/)
  expect(requested).toBe(false)
})

const lengths: [Channel, number, string, 'text' | 'markdown'][] = [
  ['telegram', 4096, '文', 'text'],
  ['discord', 2000, '文', 'text'],
  ['wecom', 2048, '文', 'text'],
  ['wecom', 4096, '文', 'markdown'],
  ['ntfy', 4096, '文', 'text'],
]

it.each(lengths)(
  'bounds %s messages at %i without splitting UTF-8 or losing content silently',
  async (id, max, char, format) => {
    const bytes = id === 'wecom' || id === 'ntfy'
    const unit = bytes ? Buffer.byteLength(char) : 1
    const limit = id === 'ntfy' ? max : max - 2
    const body = char.repeat(Math.floor(limit / unit)) + 'x'.repeat(limit % unit)
    const data = input(id, { message: { ...message, title: 'A', body, format } })
    let requested = 0
    data.network.request = async () => {
      requested++
      return { status: 500, body: '', headers: {} }
    }
    await expect(provider(id).send(data)).rejects.toThrow(/HTTP 500/)
    data.message.body += 'x'
    await expect(provider(id).send(data)).rejects.toThrow(/limit|long|size/i)
    expect(requested).toBe(1)
  },
)
