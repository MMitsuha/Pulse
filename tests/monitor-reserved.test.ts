import { it, expect, vi } from 'vitest'
import { fixture, credentials } from './helpers/app'
import type { Monitor, MonitorSaved } from '../packages/types/src'

const lookup = vi.hoisted(() => vi.fn())
vi.mock('node:dns/promises', () => ({ lookup }))
const signal = new AbortController().signal

it('allows a reserved DNS result only on the opted-in job and rechecks after revocation', async () => {
  lookup.mockResolvedValue([{ address: '198.18.1.2', family: 4 }])
  const f = await fixture()
  try {
    await f.setup()
    const base = {
      name: 'Proxy DNS',
      provider: 'dns',
      config: { host: 'service.example.test' },
      intervalSec: 300,
      failureThreshold: 1,
      retries: 0,
    }
    const { id } = await f.api<MonitorSaved>('/monitors', 'POST', base)
    const path = '/monitors/' + id
    const read = () => f.api<Monitor>(path)
    await vi.waitFor(
      async () =>
        expect(await read()).toMatchObject({
          allowReserved: false,
          status: 'DOWN',
          message: 'Reserved address blocked',
        }),
      { timeout: 2500 },
    )
    await f.api(path, 'PUT', { ...base, config: {}, allowReserved: true })
    await vi.waitFor(
      async () =>
        expect(await read()).toMatchObject({ allowReserved: true, allowPrivate: false, status: 'UP' }),
      { timeout: 2500 },
    )
    await expect(f.app.ctx.get('network')!.resolve(base.config.host, signal)).rejects.toThrow(
      'Reserved address blocked',
    )
    await f.restart()
    expect((await read()).allowReserved).toBe(true)
    await f.api(path, 'PUT', { ...base, config: {}, allowReserved: false })
    await vi.waitFor(
      async () => expect(await read()).toMatchObject({ status: 'DOWN', allowReserved: false }),
      { timeout: 2500 },
    )
  } finally {
    await f.close()
  }
})

it('applies each grant to its exact host and checks every DNS answer for all five providers', async () => {
  const f = await fixture()
  try {
    const ctx = f.app.ctx
    const host = 'service.example.test'
    const fake = { address: '198.19.255.254', family: 4 }
    const local = { address: '192.168.1.5', family: 4 }
    for (const id of ['http', 'websocket', 'tls', 'tcp', 'dns']) {
      const fields = ctx.get('providers')!.monitors.get(id)!.fields
      const config = { host, url: 'https://' + host + '/health' }
      const network = (allowPrivate: boolean, allowReserved: boolean) =>
        ctx.get('monitorNetwork')!(fields, { config, allowPrivate, allowReserved })
      lookup.mockResolvedValue([fake])
      await expect(network(false, true).resolve(host, signal)).resolves.toEqual(fake)
      await expect(network(false, true).resolve('sub.' + host, signal)).rejects.toThrow()
      await expect(network(true, false).resolve(host, signal)).rejects.toThrow()
      lookup.mockResolvedValue([fake, local])
      await expect(network(false, true).resolve(host, signal)).rejects.toThrow(
        'Local destination not allowed',
      )
      await expect(network(true, true).resolve(host, signal)).resolves.toEqual(fake)
      lookup.mockResolvedValue([fake, { address: '169.254.169.254', family: 4 }])
      await expect(network(true, true).resolve(host, signal)).rejects.toThrow(
        'Destination not permitted',
      )
    }
  } finally {
    await f.close()
  }
})

it('keeps non-eligible address classes blocked even with both switches enabled', async () => {
  const f = await fixture()
  try {
    const ctx = f.app.ctx
    const fields = ctx.get('providers')!.monitors.get('tcp')!.fields
    const resolve = (host: string) =>
      ctx.get('monitorNetwork')!(fields, {
        config: { host },
        allowPrivate: true,
        allowReserved: true,
      }).resolve(host, signal)
    for (const host of [
      '198.18.0.1',
      '198.19.255.254',
      '192.0.2.1',
      '203.0.113.42',
      '2001:db8::2',
      '2001:2::1',
    ]) {
      await expect(resolve(host)).resolves.toMatchObject({ address: host })
    }
    for (const host of [
      '169.254.169.254',
      '168.63.129.16',
      '0.0.0.0',
      '100.100.100.200',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::ffff:127.0.0.1',
      'fe80::1',
      'ff02::1',
      'fd00:ec2::254',
      'metadata.google.internal',
    ]) {
      await expect(resolve(host), host).rejects.toThrow('Destination not permitted')
    }
  } finally {
    await f.close()
  }
})

it('requires admin sessions for granting, revoking, or retargeting a reserved monitor', async () => {
  const f = await fixture()
  try {
    await f.setup()
    await f.app.configure('scheduler', { enabled: false })
    const spec = {
      name: 'Reserved',
      provider: 'tcp',
      config: { host: '198.18.0.1', port: 8443 },
      allowReserved: true,
      authorized: true,
    }
    const { id } = await f.api<MonitorSaved>('/monitors', 'POST', spec)
    expect(
      (
        await f.request('/monitors', 'POST', {
          name: 'Push',
          provider: 'heartbeat',
          allowReserved: true,
        })
      ).status,
    ).toBe(400)
    const { value } = await f.api<{ value: string }>('/tokens', 'POST', {
      name: 'Automation',
      scopes: ['monitors:write'],
    })
    expect(
      (await f.request('/monitors', 'POST', spec, { authorization: 'Bearer ' + value })).status,
    ).toBe(403)
    const operator = { ...credentials, username: 'operator' }
    await f.api('/users', 'POST', { ...operator, role: 'operator' })
    await f.api('/login', 'POST', operator)
    expect((await f.request('/monitors', 'POST', spec)).status).toBe(403)
    expect((await f.request('/monitors/' + id, 'PUT', { ...spec, allowReserved: false })).status).toBe(
      403,
    )
    expect(
      (await f.request('/monitors/' + id, 'PUT', { ...spec, config: { ...spec.config, port: 443 } }))
        .status,
    ).toBe(403)
  } finally {
    await f.close()
  }
})

it('an explicit HTTPS redirect can only inherit the current monitor reserved-address grant', async () => {
  const f = await fixture()
  try {
    const ctx = f.app.ctx
    const provider = ctx.get('providers')!.monitors.get('http')!
    const config = provider.validate({
      url: 'https://app.example.test/',
      maxRedirects: 2,
      redirectOrigin: 'https://login.example.test',
    })
    const scoped = ctx.get('monitorNetwork')!(provider.fields, {
      config,
      allowPrivate: true,
      allowReserved: true,
    })
    const fake = { address: '198.18.1.2', family: 4 }
    lookup.mockResolvedValue([fake])
    await expect(scoped.resolve('login.example.test', signal)).resolves.toEqual(fake)
    await expect(scoped.resolve('other.example.test', signal)).rejects.toThrow()
    await expect(
      ctx.get('monitorNetwork')!(provider.fields, { config, allowPrivate: true }).resolve(
        'login.example.test',
        signal,
      ),
    ).rejects.toThrow()
    lookup.mockResolvedValue([{ address: '10.1.2.3', family: 4 }])
    await expect(scoped.resolve('login.example.test', signal)).rejects.toThrow()
    await expect(scoped.resolve('app.example.test', signal)).resolves.toMatchObject({ family: 4 })
  } finally {
    await f.close()
  }
})
