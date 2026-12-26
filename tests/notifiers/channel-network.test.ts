import { createServer } from 'node:http'
import { connect } from 'node:net'
import { expect, it, onTestFinished, vi } from 'vitest'
import { fixture, credentials } from '../helpers/app'
import { listen } from '../providers/fixtures'
import { configs } from './fixtures'
import type { NotificationChannel } from '@pulse/types'

async function instance() {
  const app = await fixture()
  onTestFinished(() => app.close())
  await app.setup()
  return app
}

it('keeps encrypted per-channel policies across edits, restart and backup, without exposing proxy credentials', async () => {
  const f = await instance()
  const spec = { name: 'One', provider: 'telegram', config: configs.telegram }
  const proxyUrl = 'https://user:proxy-password@proxy.example.test:3128'
  const policy = { allowFakeIp: true, proxyUrl }
  const { id } = await f.api('/channels', 'POST', { ...spec, network: policy })
  await f.api('/channels', 'POST', { ...spec, name: 'Two' })
  await f.api('/channels/' + id, 'PUT', {
    ...spec,
    config: { chatId: configs.telegram.chatId },
    name: 'Edited',
  })
  await f.restart()
  const assertPolicy = async (app: typeof f) => {
    const channels = await app.api<NotificationChannel[]>('/channels')
    expect(channels.find((c) => c.id === id)?.network).toMatchObject({
      allowFakeIp: true,
      allowPrivate: false,
      allowReserved: false,
      hasProxy: true,
    })
    expect(channels.find((c) => c.id !== id)?.network).toMatchObject({
      allowFakeIp: false,
      hasProxy: false,
    })
    expect(JSON.stringify(channels)).not.toMatch(/proxy-password|proxy.example.test|fake-bot-token/)
    expect(
      JSON.stringify(await app.app.ctx.get('db')!.all('SELECT * FROM notification_channels')),
    ).not.toContain('proxy-password')
  }
  await assertPolicy(f)
  const passphrase = 'protected test passphrase'
  const backup = await f.api('/backup/export', 'POST', { passphrase })
  const other = await instance()
  await other.api('/backup/restore', 'POST', { backup, passphrase, confirm: true, authorized: true })
  await assertPolicy(other)
  await f.api('/channels/' + id, 'PUT', { ...spec, network: { allowFakeIp: false, proxyUrl: null } })
  expect(
    (await f.api<NotificationChannel[]>('/channels')).find((c) => c.id === id)?.network,
  ).toMatchObject({ allowFakeIp: false, hasProxy: false })
  const guest = { ...credentials, username: 'operator' }
  await f.api('/users', 'POST', { ...guest, role: 'operator' })
  await f.api('/login', 'POST', guest)
  expect((await f.request('/channels/' + id, 'PUT', { ...spec, network: policy })).status).toBe(403)
  expect((await f.api<NotificationChannel[]>('/channels'))[0].network).toBeUndefined()
})

it('validates network settings and never accepts a TLS verification bypass', async () => {
  const f = await instance()
  for (const network of [
    { allowPrivate: 'true' },
    { allowFakeIp: 1 },
    { verifyTls: false },
    { proxyUrl: 'file:///tmp/socket' },
    { proxyUrl: 'http://127.0.0.1/path' },
    { proxyUrl: 'http://name:password@proxy.test' },
    { caPem: 'invalid' },
  ]) {
    expect(
      (
        await f.request('/channels', 'POST', {
          name: 'Bad',
          provider: 'webhook',
          config: configs.webhook,
          network,
        })
      ).status,
    ).toBe(400)
  }
})

it('applies and revokes a single channel grant on the next delivery without restarting the dispatcher', async () => {
  const f = await instance()
  let received = 0
  const port = await listen(
    createServer((_req, res) => {
      received++
      res.end('ok')
    }),
  )
  const spec = {
    provider: 'webhook',
    name: 'Local',
    config: { url: 'http://127.0.0.1:' + port + '/alert' },
  }
  const { id } = await f.api('/channels', 'POST', spec)
  const endpoint = '/channels/' + id
  async function send(status: string) {
    const result = await f.api(endpoint + '/test', 'POST', {})
    await vi.waitFor(async () => expect((await f.api('/deliveries/' + result.id)).status).toBe(status), {
      timeout: 4000,
    })
  }
  await send('failed')
  await f.api(endpoint, 'PUT', { ...spec, network: { allowPrivate: true } })
  await send('sent')
  await f.api(endpoint, 'PUT', { ...spec, network: { allowPrivate: false } })
  await send('failed')
  expect(received).toBe(1)
})

it('tunnels only to the pinned recipient through a per-channel CONNECT proxy', async () => {
  const f = await instance()
  const endpoint = await listen(createServer((_req, res) => res.end('OK')))
  const tunnels: string[] = []
  const proxy = createServer()
  proxy.on('connect', (req, client, head) => {
    tunnels.push(req.url!)
    const remote = connect(endpoint, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) remote.write(head)
      client.pipe(remote).pipe(client)
    })
    client.on('close', () => remote.destroy())
  })
  const proxyUrl = 'http://127.0.0.1:' + (await listen(proxy))
  const url = 'http://127.0.0.1:' + endpoint + '/hook'
  const ctx = f.app.ctx
  const provider = ctx.get('providers')!.notifiers.get('webhook')!
  const scoped = ctx.get('notifierNetwork')!(provider, { url }, { allowPrivate: true, proxyUrl })
  expect((await scoped.request(url, { signal: AbortSignal.timeout(3000) })).body).toBe('OK')
  expect(tunnels).toEqual(['127.0.0.1:' + endpoint])
  await expect(
    scoped.request('http://127.0.0.1:1/', { signal: AbortSignal.timeout(500) }),
  ).rejects.toThrow()
  expect(tunnels).toHaveLength(1)
})

it('revokes implicit permission carryover when the saved endpoint changes', async () => {
  const app = await instance()
  const spec = { provider: 'webhook', name: 'Private', config: { url: 'https://example.test/path' } }
  const { id } = await app.api('/channels', 'POST', {
    ...spec,
    network: { allowPrivate: true, proxyUrl: 'http://proxy.example.test:3128' },
  })
  await app.api('/channels/' + id, 'PUT', { ...spec, config: { url: 'https://new.example.test/path' } })
  const [channel] = await app.api<NotificationChannel[]>('/channels')
  expect(channel.network).toMatchObject({ allowPrivate: false, hasProxy: false })
})

it('allows a separate CA through CONNECT and rejects an unrelated certificate', async () => {
  const { execFileSync } = await import('node:child_process')
  const { createServer: tlsServer } = await import('node:https')
  const { mkdtempDisposableSync, readFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  using dir = mkdtempDisposableSync(join(tmpdir(), 'pulse-channel-tls-'))
  const keyPath = join(dir.path, 'key.pem')
  const cert = execFileSync(
    'openssl',
    [
      'req',
      '-keyout',
      keyPath,
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  )
  const key = readFileSync(keyPath)
  const f = await instance()
  const endpoint = await listen(tlsServer({ cert, key }, (_req, res) => res.end('trusted')))
  const proxy = createServer()
  let count = 0
  proxy.on('connect', (_req, client) => {
    count++
    const remote = connect(endpoint, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      client.pipe(remote).pipe(client)
    })
    remote.on('error', () => client.destroy())
    client.on('close', () => remote.destroy())
  })
  const proxyUrl = 'http://127.0.0.1:' + (await listen(proxy))
  const url = 'https://127.0.0.1:' + endpoint + '/hook'
  const ctx = f.app.ctx
  const provider = ctx.get('providers')!.notifiers.get('webhook')!
  const send = (caPem?: string) =>
    ctx.get('notifierNetwork')!(provider, { url }, { allowPrivate: true, proxyUrl, caPem }).request(
      url,
      { signal: AbortSignal.timeout(3000) },
    )
  await expect(send()).rejects.toThrow()
  expect((await send(cert)).body).toBe('trusted')
  expect(count).toBe(2)
  const spec = {
    provider: 'webhook',
    name: 'CA',
    config: { url },
    network: { caPem: cert, allowPrivate: true, proxyUrl },
  }
  await f.api('/channels', 'POST', spec)
  const [saved] = await f.api<NotificationChannel[]>('/channels')
  expect(saved.network).toMatchObject({ hasCa: true, hasProxy: true })
  expect(JSON.stringify(saved)).not.toContain('BEGIN CERTIFICATE')
})
