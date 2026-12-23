import { createServer } from 'node:http'
import { once } from 'node:events'
import { it, expect, vi } from 'vitest'
import type { Monitor, MonitorSaved } from '../packages/types/src'
import { fixture, credentials } from './helpers/app'

it('limits access to a local service to one opted-in monitor and survives restarts', async () => {
  const target = createServer((_, reply) => {
    hits++
    reply.end('ok')
  })
  let hits = 0
  target.listen(0, '127.0.0.1')
  await once(target, 'listening')
  const address = target.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  const f = await fixture()
  const config = { url: 'http://127.0.0.1:' + address.port + '/health' }
  const base = {
    name: 'Service',
    provider: 'http',
    config,
    intervalSec: 300,
    retries: 0,
    failureThreshold: 1,
  }
  const read = (id: string) => f.api<Monitor>('/monitors/' + id)
  try {
    await f.setup()
    const first = await f.api<MonitorSaved>('/monitors', 'POST', base)
    const second = await f.api<MonitorSaved>('/monitors', 'POST', {
      ...base,
      name: 'Other',
      allowPrivate: true,
    })
    await vi.waitFor(
      async () => {
        expect(await read(first.id)).toMatchObject({
          allowPrivate: false,
          status: 'DOWN',
          message: 'Local destination not allowed',
        })
        expect(await read(second.id)).toMatchObject({ allowPrivate: true, status: 'UP' })
      },
      { timeout: 2500 },
    )
    expect(hits).toBe(1)
    await f.restart()
    expect((await read(second.id)).allowPrivate).toBe(true)
    await f.api('/monitors/' + second.id, 'PUT', { ...base, config: {}, allowPrivate: false })
    await vi.waitFor(async () => expect((await read(second.id)).status).toBe('DOWN'))
    expect(hits).toBe(1)
    await f.api('/monitors/' + first.id, 'PUT', { ...base, config: {}, allowPrivate: true })
    await vi.waitFor(async () => expect((await read(first.id)).status).toBe('UP'))
    expect(hits).toBe(2)
    await expect(
      f.app.ctx.get('network')!.resolve('127.0.0.1', new AbortController().signal),
    ).rejects.toThrow()
  } finally {
    target.closeAllConnections()
    target.close()
    await f.close()
  }
})

it('only a full administrator session can grant or transfer an internal destination', async () => {
  const f = await fixture()
  try {
    await f.setup()
    await f.app.configure('scheduler', { enabled: false })
    const input = {
      provider: 'tcp',
      name: 'Internal',
      config: { host: '127.0.0.1', port: 3001 },
      allowPrivate: true,
      authorized: true,
    }
    const { id } = await f.api<MonitorSaved>('/monitors', 'POST', input)
    expect(
      (await f.request('/monitors', 'POST', { provider: 'heartbeat', name: 'Cron', allowPrivate: true }))
        .status,
    ).toBe(400)
    const token = await f.api<{ value: string }>('/tokens', 'POST', {
      name: 'Deploy',
      scopes: ['monitors:write'],
    })
    const headers = { authorization: 'Bearer ' + token.value }
    expect((await f.request('/monitors', 'POST', input, headers)).status).toBe(403)
    const account = { ...credentials, username: 'operator' }
    await f.api('/users', 'POST', { ...account, role: 'operator' })
    await f.api('/login', 'POST', account)
    expect((await f.request('/monitors', 'POST', input)).status).toBe(403)
    expect(
      (await f.request('/monitors/' + id, 'PUT', { ...input, config: { ...input.config, port: 3002 } }))
        .status,
    ).toBe(403)
    expect((await f.request('/monitors/' + id, 'PUT', { ...input, allowPrivate: false })).status).toBe(
      403,
    )
    expect((await f.api<Monitor>('/monitors/' + id)).allowPrivate).toBe(true)
  } finally {
    await f.close()
  }
})

it('uses the target declaration for each probe and never authorizes other destinations or reserved ranges', async () => {
  const f = await fixture()
  try {
    await f.setup()
    const ctx = f.app.ctx
    const signal = new AbortController().signal
    for (const id of ['http', 'tcp', 'dns', 'tls', 'websocket']) {
      const fields = ctx.get('providers')!.monitors.get(id)!.fields
      const network = ctx.get('monitorNetwork')!(fields, {
        allowPrivate: true,
        config: { url: 'http://10.1.2.3:8080', host: '10.1.2.3' },
      })
      await expect(network.resolve('10.1.2.3', signal)).resolves.toMatchObject({ address: '10.1.2.3' })
      await expect(network.resolve('10.1.2.4', signal)).rejects.toThrow()
    }
    const fields = ctx.get('providers')!.monitors.get('tcp')!.fields
    for (const host of ['169.254.169.254', '0.0.0.0', '198.18.0.1', '224.0.0.1', 'fd00:ec2::254']) {
      const network = ctx.get('monitorNetwork')!(fields, { allowPrivate: true, config: { host } })
      await expect(network.resolve(host, signal)).rejects.toThrow()
    }
  } finally {
    await f.close()
  }
})
