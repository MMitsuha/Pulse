import { it, expect } from 'vitest'
import { fixture } from './helpers/app'
import type { MonitorSaved, Monitor } from '../packages/types/src'
import { provider, input } from './providers/monitors'
import { createNetwork } from '../packages/server/src/network'

const base = {
  name: 'Orders',
  provider: 'http',
  config: { url: 'https://orders.example.test/health' },
  failureThreshold: 2,
}
it('the role-checked form saves directly but a token needs permission and explicit target authorization', async () => {
  const f = await fixture()
  try {
    await f.setup()
    await f.app.configure('scheduler', { enabled: false })
    const { id } = await f.api<MonitorSaved>('/monitors', 'POST', base)
    expect(id).toBeTruthy()
    const token = await f.api<{ value: string }>('/tokens', 'POST', {
      name: 'writer',
      scopes: ['monitors:write'],
    })
    const headers = { authorization: 'Bearer ' + token.value }
    expect((await f.request('/monitors', 'POST', base, headers)).status).toBe(400)
    expect((await f.request('/monitors/' + id, 'PUT', base, headers)).status).toBe(400)
    expect((await f.request('/monitors', 'POST', { ...base, authorized: true }, headers)).status).toBe(
      200,
    )
    expect((await f.request('/monitors', 'POST', { ...base, authorized: false })).status).toBe(400)
  } finally {
    await f.close()
  }
})
it('renaming a failed monitor retains the failure streak, check time, current lease and due time', async () => {
  const f = await fixture()
  try {
    await f.setup()
    await f.app.configure('scheduler', { enabled: false })
    const ctx = f.app.ctx,
      jobs = ctx.get('monitors')!
    const { id } = await f.api<MonitorSaved>('/monitors', 'POST', { ...base, authorized: true })
    const path = '/monitors/' + id,
      now = Date.now()
    const [job] = await jobs.claim(1, now)
    const failed = { ok: false, latencyMs: 1, message: 'Connection refused' }
    await jobs.finish(job, failed, 1, now)
    const change = { ...base, authorized: true, config: {}, name: 'New name', tags: ['prod'] }
    await f.api(path, 'PUT', change)
    expect(await f.api<Monitor>(path)).toMatchObject({
      name: 'New name',
      checkedAt: now,
      failures: 1,
      latencyMs: 1,
    })
    expect(await jobs.claim(1, now + 1000)).toEqual([])
    const [inFlight] = await jobs.claim(1, now + 60000)
    await f.api(path, 'PUT', { ...change, group: 'Edge' })
    expect(await jobs.finish(inFlight, failed, 1, now + 60001)).toBe(true)
    expect(await f.api<Monitor>(path)).toMatchObject({ status: 'DOWN', failures: 2 })
    await f.api(path, 'PUT', { ...change, intervalSec: 15 })
    expect(await f.api<Monitor>(path)).toMatchObject({ status: 'DOWN', failures: 2 })
    await f.api(path, 'PUT', { ...change, config: { url: 'https://replacement.example.test/health' } })
    expect(await f.api<Monitor>(path)).toMatchObject({ status: 'PENDING', failures: 0, checkedAt: null })
  } finally {
    await f.close()
  }
})
it('distinguishes local address policy from reserved address space without returning the destination', async () => {
  const network = createNetwork()
  const check = (url: string) => provider('http').check(input({ url }, { network }))
  const local = await check('http://127.0.0.1/test?key=private')
  const restricted = await check('http://198.18.0.1/test?key=private')
  expect(local).toMatchObject({ ok: false, message: 'Local destination not allowed' })
  expect(restricted).toMatchObject({ ok: false, message: 'Reserved address blocked' })
  expect(JSON.stringify([local, restricted])).not.toMatch(/127\.0|198\.18|private|test\?/)
})

it('reports socket categories without leaking the host, path, or credentials', async () => {
  const http = provider('http')
  for (const [code, expected] of [
    ['ECONNREFUSED', 'Connection refused'],
    ['ERR_TLS_CERT_ALTNAME_INVALID', 'Certificate hostname mismatch'],
    ['ENOTFOUND', 'Name resolution failed'],
    ['OTHER', 'HTTP request failed'],
  ]) {
    const network = {
      ...input({}).network,
      request: async () => {
        throw Object.assign(new Error('private fixture payload'), { code })
      },
    }
    const check = await http.check(input(base.config, { network }))
    expect(check.message).toBe(expected)
    expect(JSON.stringify(check)).not.toMatch(/private|fixture|orders/)
  }
})
