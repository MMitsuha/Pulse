import https from 'node:https'
import { expect, it, vi, onTestFinished } from 'vitest'
import { fixture } from '../helpers/app'

const lookup = vi.hoisted(() => vi.fn())
vi.mock('node:dns/promises', () => ({ lookup }))
const signal = new AbortController().signal
const url = 'https://api.telegram.org/bot123:fixture/sendMessage'
const fake = { family: 4, address: '198.18.1.2' }
async function setup() {
  const f = await fixture()
  onTestFinished(() => f.close())
  const send = vi.spyOn(https, 'request').mockImplementation(() => {
    throw new Error('test transport')
  })
  onTestFinished(() => send.mockRestore())
  lookup.mockResolvedValue([fake])
  return { ctx: f.app.ctx, send }
}
it('allows only the configured Telegram HTTPS origin and only for its notification provider', async () => {
  const { ctx, send } = await setup()
  const channels = ctx.get('notifierNetwork')!
  const telegram = ctx.get('providers')!.notifiers.get('telegram')!
  const tg = channels(telegram, {}, { allowFakeIp: true })
  for (const net of [
    ctx.get('network')!,
    channels(telegram, {}, {}),
    channels(
      ctx.get('providers')!.notifiers.get('webhook')!,
      { url: 'https://example.test/' },
      { allowFakeIp: true },
    ),
    channels(ctx.get('providers')!.notifiers.get('discord')!, { url: 'https://discord.com/' }, {}),
    ctx.get('monitorNetwork')!([], { config: {}, allowPrivate: false }),
  ]) {
    await expect(net.request(url, { signal })).rejects.toThrow(
      /Reserved address blocked|Destination not permitted/,
    )
  }
  for (const other of [
    url.replace('https:', 'http:'),
    url.replace('.org/', '.org:8443/'),
    url.replace('.org/', '.org.example.test/'),
  ]) {
    await expect(tg.request(other, { signal })).rejects.toThrow('Destination not permitted')
  }
  await expect(tg.resolve('api.telegram.org', signal)).rejects.toThrow('Reserved address blocked')
  for (const record of [
    { family: 4, address: '127.0.0.1' },
    { family: 4, address: '192.0.2.1' },
    { family: 4, address: '169.254.169.254' },
    { family: 6, address: '2001:db8::1' },
  ]) {
    lookup.mockResolvedValue([fake, record])
    await expect(tg.request(url, { signal })).rejects.toThrow()
  }
  expect(send).not.toHaveBeenCalled()
  for (const address of ['198.18.0.1', '198.19.255.254']) {
    lookup.mockResolvedValue([{ family: 4, address }])
    await expect(tg.request(url, { signal })).rejects.toThrow('Network operation failed')
    expect(send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        hostname: address,
        servername: 'api.telegram.org',
        rejectUnauthorized: true,
        checkServerIdentity: expect.any(Function),
      }),
      expect.any(Function),
    )
  }
  expect(send).toHaveBeenCalledTimes(2)
})
it('keeps Fake-IP access off by default for Telegram', async () => {
  const { ctx, send } = await setup()
  await expect(
    ctx.get('notifierNetwork')!(ctx.get('providers')!.notifiers.get('telegram')!, {}, {}).request(url, {
      signal,
    }),
  ).rejects.toThrow('Reserved address blocked')
  expect(send).not.toHaveBeenCalled()
})

it('separates Fake-IP from other reserved ranges for both URL and SMTP destinations', async () => {
  const { ctx, send } = await setup()
  const channels = ctx.get('notifierNetwork')!
  const registry = ctx.get('providers')!.notifiers
  const webhook = registry.get('webhook')!
  const mail = registry.get('email')!
  const host = 'notify.example.test'
  const origin = 'https://' + host
  for (const [policy, permitted, denied] of [
    [{ allowFakeIp: true }, '198.18.1.2', '192.0.2.1'],
    [{ allowReserved: true }, '192.0.2.1', '198.18.1.2'],
    [{ allowPrivate: true }, '127.0.0.1', '198.18.1.2'],
  ] as const) {
    const web = channels(webhook, { url: origin }, policy)
    const smtp = channels(mail, { host, port: 465 }, policy)
    lookup.mockResolvedValue([{ address: permitted, family: 4 }])
    await expect(smtp.resolve(host, signal)).resolves.toEqual({ address: permitted, family: 4 })
    await expect(smtp.resolve('other.example.test', signal)).rejects.toThrow()
    send.mockClear()
    await expect(web.request(origin, { signal })).rejects.toThrow('Network operation failed')
    expect(send).toHaveBeenCalledOnce()
    lookup.mockResolvedValue([{ address: denied, family: 4 }])
    await expect(smtp.resolve(host, signal)).rejects.toThrow()
    await expect(web.request(origin, { signal })).rejects.toThrow()
    expect(send).toHaveBeenCalledOnce()
  }
})
