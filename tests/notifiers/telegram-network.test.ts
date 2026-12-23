import https from 'node:https'
import { expect, it, vi, onTestFinished } from 'vitest'
import { fixture } from '../helpers/app'

const lookup = vi.hoisted(() => vi.fn())
vi.mock('node:dns/promises', () => ({ lookup }))
const signal = new AbortController().signal
const url = 'https://api.telegram.org/bot123:fixture/sendMessage'
const fake = { family: 4, address: '198.18.1.2' }
async function setup(enabled: boolean) {
  const f = await fixture({ telegramFakeIp: enabled })
  onTestFinished(() => f.close())
  const send = vi.spyOn(https, 'request').mockImplementation(() => {
    throw new Error('test transport')
  })
  onTestFinished(() => send.mockRestore())
  lookup.mockResolvedValue([fake])
  return { ctx: f.app.ctx, send }
}
it('allows only the configured Telegram HTTPS origin and only for its notification provider', async () => {
  const { ctx, send } = await setup(true)
  const channels = ctx.get('notifierNetwork')!
  const tg = channels('telegram')
  for (const net of [
    ctx.get('network')!,
    channels('webhook'),
    channels('discord'),
    ctx.get('monitorNetwork')!([], { config: {}, allowPrivate: false }),
  ]) {
    await expect(net.request(url, { signal })).rejects.toThrow('Reserved address blocked')
  }
  for (const other of [
    url.replace('https:', 'http:'),
    url.replace('.org/', '.org:8443/'),
    url.replace('.org/', '.org.example.test/'),
  ]) {
    await expect(tg.request(other, { signal })).rejects.toThrow('Reserved address blocked')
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
  const { ctx, send } = await setup(false)
  await expect(ctx.get('notifierNetwork')!('telegram').request(url, { signal })).rejects.toThrow(
    'Reserved address blocked',
  )
  expect(send).not.toHaveBeenCalled()
})
