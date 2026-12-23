import { expect, it, onTestFinished, vi } from 'vitest'
import { credentials, fixture } from './helpers/app'
import { compareCertificateExpiry, type CertificateOverview } from '../packages/types/src/certificates'
import type { MonitorSaved } from '../packages/types/src'
import type { CheckResult } from '../packages/sdk/src'

const day = 86_400_000
const target = { provider: 'tls', config: { host: 'private.example.test', port: 8443 }, intervalSec: 5 }
const valid = (certificateDays: number) => ({ ok: true, certificateDays, message: 'Certificate valid' })
const failure = { ok: false, message: 'Check timed out' }

async function setup() {
  const f = await fixture()
  onTestFinished(() => f.close())
  await f.setup()
  await f.app.configure('scheduler', { enabled: false })
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  onTestFinished(() => clock.mockRestore())
  const create = async (name: string, options: object = {}) =>
    (await f.api<MonitorSaved>('/monitors', 'POST', { ...target, name, ...options })).id
  const read = async () => (await f.api<CertificateOverview>('/certificates')).certificates
  const jobs = f.app.ctx.get('monitors')!
  async function check(at: number, outcomes: Record<string, CheckResult>) {
    clock.mockReturnValue(at)
    const claimed = await jobs.claim(100, at)
    expect(claimed.map((job) => job.id).sort()).toEqual(Object.keys(outcomes).sort())
    for (const job of claimed) await jobs.finish(job, outcomes[job.id], 1, at)
  }
  return { f, now, create, check, read, clock }
}

it('includes all TLS monitors with inclusive expiry bands and keeps unknowns last in both orders', async () => {
  const { f, create, check, read, now } = await setup()
  const values = [31, 30, 15, 14, 8, 7, 0, -1]
  const results: Record<string, CheckResult> = {}
  for (const days of values) {
    results[await create(String(days))] =
      days < 0 ? { ok: false, certificateDays: days, message: 'Check failed' } : valid(days)
  }
  results[await create('Failed')] = failure
  await check(now, results)
  const waiting = await create('Waiting')
  await f.api('/monitors', 'POST', { name: 'Other', provider: 'heartbeat' })
  const list = await read()
  expect(list.map((row) => [row.remainingDays, row.band])).toEqual([
    [-1, 'expired'],
    [0, '7d'],
    [7, '7d'],
    [8, '14d'],
    [14, '14d'],
    [15, '30d'],
    [30, '30d'],
    [31, 'later'],
    [null, 'unknown'],
    [null, 'unknown'],
  ])
  expect(list[8]).toMatchObject({ checkOk: false, observedAt: null, stale: false })
  expect(list[9]).toMatchObject({ id: waiting, checkedAt: null, checkOk: null, observedAt: null })
  expect(list.sort((a, b) => compareCertificateExpiry(a, b, true)).map((r) => r.remainingDays)).toEqual([
    ...values,
    null,
    null,
  ])
})

it('ages the last certificate observation through a long run of failed checks and eventual cleanup', async () => {
  const { f, create, check, read, now, clock } = await setup()
  const id = await create('Payments')
  await check(now, { [id]: valid(1) })
  await check(now + 5000, { [id]: failure })
  expect(await read()).toMatchObject([
    {
      status: 'UP',
      checkOk: false,
      checkedAt: now + 5000,
      observedAt: now,
      certificateDays: 1,
      remainingDays: 1,
      stale: true,
    },
  ])
  const db = f.app.ctx.get('db')!
  for (let i = 2; i <= 40; i++)
    await db.run(
      `INSERT INTO monitor_results(id,monitor_id,at,status,ok,latency_ms,message,attempts)
       VALUES(?,?,?,'DOWN',0,1,'network error',1)`,
      [String(i), id, now + 5000 * i],
    )
  clock.mockReturnValue(now + day * 2 - 1)
  expect(await read()).toMatchObject([
    {
      checkedAt: now + 200000,
      observedAt: now,
      remainingDays: 0,
      band: '7d',
      stale: true,
    },
  ])
  clock.mockReturnValue(now + day * 2)
  expect(await read()).toMatchObject([
    {
      remainingDays: -1,
      band: 'expired',
      confirmedExpired: false,
      stale: true,
    },
  ])
  await db.run('DELETE FROM monitor_results WHERE at=?', [now])
  expect(await read()).toMatchObject([
    {
      observedAt: null,
      remainingDays: null,
      band: 'unknown',
      checkOk: false,
    },
  ])
})

it('recognizes expiry on a rejected handshake, distinguishes zero full days and recovers on renewal', async () => {
  const { create, check, read, now } = await setup()
  const before = await create('Before')
  const at = await create('At')
  const expired = { ok: false, message: 'Certificate expired' }
  await check(now, { [before]: valid(0), [at]: valid(7) })
  expect((await read())[0]).toMatchObject({ band: '7d', confirmedExpired: false })
  await check(now + 5000, { [before]: { ...expired, certificateDays: 0 }, [at]: expired })
  const results = await read()
  for (const row of results)
    expect(row).toMatchObject({
      band: 'expired',
      confirmedExpired: true,
      checkOk: false,
      observedAt: now + 5000,
      stale: false,
    })
  expect(results.find((row) => row.id === at)?.remainingDays).toBeNull()
  await check(now + 10000, { [before]: valid(90), [at]: failure })
  expect(await read()).toMatchObject([
    { id: at, band: 'expired', confirmedExpired: true, stale: true },
    { id: before, band: 'later', confirmedExpired: false, stale: false },
  ])
})

it('marks suspended and overdue observations stale even when no checks run during a window', async () => {
  const { create, check, read, clock, now, f } = await setup()
  const windows = [{ title: 'Deploy', startsAt: now + 1000, endsAt: now + 60000 }]
  const a = await create('A', { windows })
  const b = await create('B', { windows })
  const c = await create('C', { intervalSec: 3600 })
  await check(now + 1, { [a]: valid(8), [b]: valid(15), [c]: valid(31) })
  await f.api('/monitors/bulk', 'POST', { ids: [b], action: 'pause' })
  clock.mockReturnValue(now + 1000)
  expect(await read()).toMatchObject([
    { id: a, status: 'MAINTENANCE', stale: true },
    { id: b, status: 'PAUSED', stale: true },
    { id: c, stale: false },
  ])
  await f.api('/monitors/bulk', 'POST', { ids: [b], action: 'resume' })
  clock.mockReturnValue(now + 60000)
  expect(await read()).toMatchObject([
    { id: a, status: 'PENDING', stale: true },
    { id: b, status: 'PENDING', stale: true },
    { id: c, status: 'UP', stale: false },
  ])
  await check(now + 60000, { [a]: valid(8), [b]: valid(15) })
  expect((await read()).map((row) => row.stale)).toEqual([false, false, false])
  clock.mockReturnValue(now + 360001)
  expect((await read()).map((row) => row.stale)).toEqual([true, true, false])
  clock.mockReturnValue(now + day + 60000)
  expect((await read()).map((row) => [row.band, row.stale])).toEqual([
    ['7d', true],
    ['14d', true],
    ['30d', true],
  ])
})

it('keeps monitors visible with stale data while the TLS provider is disabled', async () => {
  const { f, create, check, read, now } = await setup()
  const id = await create('Edge')
  await check(now + 1, { [id]: valid(6) })
  await f.app.configure('monitor-tls', { enabled: false })
  expect(await read()).toMatchObject([{ id, band: '7d', stale: true }])
})

it('discards ambiguous certificate evidence when two targets are checked at the same timestamp', async () => {
  const { f, create, check, read, now } = await setup()
  const id = await create('Edge')
  await check(now, { [id]: valid(24) })
  await f.api('/monitors/' + id, 'PUT', {
    ...target,
    name: 'Updated',
    config: { host: 'next.example.test' },
  })
  await check(now, { [id]: failure })
  expect(await read()).toMatchObject([{ id, band: 'unknown', observedAt: null }])
})

it('preserves observations across display edits but never reuses a prior target after a failed probe', async () => {
  const { create, check, read, clock, now, f } = await setup()
  const id = await create('Old')
  await check(now + 1, { [id]: valid(21) })
  const update = (host: string) =>
    f.api('/monitors/' + id, 'PUT', {
      ...target,
      name: 'New',
      group: 'Edge',
      config: { ...target.config, host },
    })
  await update(target.config.host)
  expect(await read()).toMatchObject([{ name: 'New', group: 'Edge', remainingDays: 21 }])
  // This change shares a timestamp with the last observation from the previous host.
  await update('next.example.test')
  expect(await read()).toMatchObject([{ observedAt: null, checkedAt: null, band: 'unknown' }])
  await check(now + 2, { [id]: failure })
  expect(await read()).toMatchObject([{ observedAt: null, checkOk: false, band: 'unknown' }])
  await check(now + 5002, { [id]: valid(47) })
  expect(await read()).toMatchObject([{ observedAt: now + 5002, remainingDays: 47, stale: false }])
  clock.mockReturnValue(now + 5003)
  await f.api('/monitors/bulk', 'POST', { ids: [id], action: 'delete' })
  expect(await read()).toEqual([])
})

it('requires read access and never returns the TLS destination, configuration or raw failure text', async () => {
  const { f, create, check, read, now } = await setup()
  const id = await create('Gateway')
  await check(now, { [id]: { ok: false, message: 'private.example.test:8443 internal-only' } })
  expect((await f.request('/certificates', 'GET', undefined, { cookie: '' })).status).toBe(401)
  const token = async (scope: string) => {
    const { value } = await f.api('/tokens', 'POST', { name: 'certs', scopes: [scope] })
    return { authorization: 'Bearer ' + value }
  }
  expect(
    (await f.request('/certificates', 'GET', undefined, await token('monitors:write'))).status,
  ).toBe(403)
  const admin = await read()
  const data = await f.api<CertificateOverview>('/certificates', 'GET', undefined, await token('read'))
  expect(data).toEqual({ asOf: now, certificates: admin })
  expect(JSON.stringify(data)).not.toMatch(
    /private\.example|internal-only|config|warningDays|message|port/,
  )
  const viewer = { ...credentials, username: 'reader' }
  await f.api('/users', 'POST', { ...viewer, role: 'viewer' })
  await f.api('/login', 'POST', viewer)
  expect(await read()).toEqual(admin)
})
