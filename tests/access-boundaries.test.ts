import { createServer } from 'node:http'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { expect, it, vi } from 'vitest'
import { credentials, fixture } from './helpers/app'
import { logJson } from '../packages/server/src'
import type { Monitor, MonitorSaved } from '../packages/types/src'

it('binds WebSocket subscriptions to the signed-in origin and immediately closes on logout', async () => {
  const f = await fixture()
  try {
    await f.setup()
    const address = f.base.replace('http:', 'ws:') + '/api/live'
    const other = new WebSocket(address, {
      headers: { cookie: f.cookie, origin: 'https://unrelated.example' },
    })
    await expect(once(other, 'open')).rejects.toThrow()
    const noSession = new WebSocket(address, { headers: { origin: f.base } })
    await expect(once(noSession, 'open')).rejects.toThrow()
    const client = new WebSocket(address, { headers: { cookie: f.cookie, origin: f.base } })
    await once(client, 'message')
    const closed = once(client, 'close')
    await f.api('/logout', 'POST', {})
    expect((await closed)[0]).toBe(1008)
  } finally {
    await f.close()
  }
})
it('protects cookie writes, enforces scoped access and revokes previous grants on password change', async () => {
  const f = await fixture()
  try {
    await f.setup()
    const old = f.cookie
    const token = await f.api<{ value: string }>('/tokens', 'POST', { name: 'read', scopes: ['read'] })
    expect(
      (await f.request('/tokens', 'POST', { name: 'read', scopes: ['read'] }, { 'x-pulse-request': '' }))
        .status,
    ).toBe(403)
    await f.api('/password', 'PUT', {
      current: credentials.password,
      password: 'new private passphrase',
    })
    expect(f.cookie).not.toBe(old)
    expect((await f.request('/users', 'GET', undefined, { cookie: old })).status).toBe(401)
    expect(
      (await f.request('/monitors', 'GET', undefined, { authorization: 'Bearer ' + token.value }))
        .status,
    ).toBe(401)
    expect((await f.request('/users')).status).toBe(200)
  } finally {
    await f.close()
  }
})
it('never forwards previous request secrets to a changed destination', async () => {
  const server = createServer((_, res) => res.end('OK'))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No port')
  const f = await fixture({ allowedHosts: ['127.0.0.1'] })
  try {
    await f.setup()
    await f.app.configure('scheduler', { enabled: false })
    const url = 'http://127.0.0.1:' + address.port + '/status'
    const input = {
      name: 'Local',
      authorized: true,
      provider: 'http',
      config: { url, headers: { 'X-Service-Key': 'private-value' } },
    }
    const { id } = await f.api<MonitorSaved>('/monitors', 'POST', input)
    const changed = { ...input, config: { url: url + '2' }, clearSecrets: ['url'] }
    expect((await f.request('/monitors/' + id, 'PUT', changed)).status).toBe(400)
    await f.api('/monitors/' + id, 'PUT', { ...changed, clearSecrets: ['headers'] })
    const row = await f.app.ctx
      .get('db')!
      .one<{ config: string }>('SELECT config FROM monitors WHERE id=?', [id])
    expect(row?.config).not.toMatch(/private-value|127\.0\.0\.1/)
    await f.api('/monitors/bulk', 'POST', { ids: [id], action: 'pause' })
    expect(JSON.stringify(await f.api('/audit'))).not.toMatch(/private-value|127\.0\.0\.1/)
    expect(await f.api('/audit')).toEqual(
      expect.arrayContaining([expect.objectContaining({ action: 'monitor.pause', resource: id })]),
    )
  } finally {
    server.close()
    await f.close()
  }
})
it('returns an unseen heartbeat to pending at maintenance end without a success sample', async () => {
  const f = await fixture()
  try {
    await f.setup()
    await f.app.configure('scheduler', { config: { tickMs: 100 } })
    const now = Date.now()
    const { id } = await f.api<MonitorSaved>('/monitors', 'POST', {
      name: 'Heartbeat',
      provider: 'heartbeat',
      intervalSec: 60,
      authorized: true,
      windows: [{ title: 'Scheduled work', startsAt: now - 1000, endsAt: now + 400 }],
    })
    const read = () => f.api<Monitor>('/monitors/' + id)
    expect((await read()).status).toBe('MAINTENANCE')
    await vi.waitFor(async () => expect((await read()).status).toBe('PENDING'), { timeout: 2000 })
    expect(await f.api('/monitors/' + id + '/results')).toEqual([])
  } finally {
    await f.close()
  }
})
it('logs only controlled metadata even if a driver error contains credentials', () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  try {
    logJson('error', 'worker.failed', {
      plugin: 'queue',
      authorization: 'secret-token',
      url: 'https://private.example',
      error: new Error('sensitive-detail'),
    })
    expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
      plugin: 'queue',
      error: 'Error',
      event: 'worker.failed',
    })
    expect(log.mock.calls[0][0]).not.toMatch(/secret-token|private\.example|sensitive-detail/)
  } finally {
    log.mockRestore()
  }
})
