import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { MonitorSaved } from '../packages/types/src'
import type { MonthlyReport, ResponsePercentiles } from '../packages/types/src/reports'
import { credentials, fixture } from './helpers/app'

const day = 86_400_000
const start = Date.UTC(2028, 1, 1)
const end = Date.UTC(2028, 2, 1)
const now = end + day + 12 * 3_600_000

async function instance(databaseUrl?: string) {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  onTestFinished(() => clock.mockRestore())
  const f = await fixture({ databaseUrl })
  onTestFinished(() => f.close())
  await f.setup()
  await f.app.configure('scheduler', { enabled: false })
  const db = f.app.ctx.get('db')!
  const metrics = f.app.ctx.get('metrics')!
  async function add(name: string, createdAt = start - day) {
    const { id } = await f.api<MonitorSaved>('/monitors', 'POST', { name, provider: 'heartbeat' })
    await db.run('UPDATE monitors SET created_at=? WHERE id=?', [createdAt, id])
    return id
  }
  async function sample(id: string, at: number, latencyMs: number, ok = true) {
    await db.tx(async (q) => {
      await q.run(
        "INSERT INTO monitor_results(id,monitor_id,at,status,ok,latency_ms,message,attempts) VALUES(?,?,?,?,?,?,'',1)",
        [randomUUID(), id, at, ok ? 'UP' : 'DOWN', +ok, latencyMs],
      )
      await metrics.record(q, id, at, { ok, message: '', latencyMs })
    })
  }
  const incident = (id: string, from: number, to: number | null) =>
    db.run(
      `INSERT INTO incidents(id,monitor_id,status,severity,started_at,updated_at,ended_at,failures,message,last_status)
        VALUES(?,?,?,'Warning',?,?,?,1,'internal reason','DEGRADED')`,
      [randomUUID(), id, to === null ? 'open' : 'resolved', from, to ?? from, to],
    )
  return { f, add, sample, incident, metrics }
}

it('weights the UTC leap-month SLA by checks and clips overlapping incidents to service time', async () => {
  const { f, add, sample, incident, metrics } = await instance()
  const a = await add('A')
  const b = await add('B', end - day)
  await add('C')
  await add('D', end)
  await sample(a, start - 1, 100, false)
  await sample(a, start, 10)
  await sample(a, start + day, 10)
  await sample(a, end - 1, 10)
  await sample(a, end, 100, false)
  await sample(b, end - 1, 100, false)
  await incident(a, start - day, start)
  await incident(a, start - 10, start + 1000)
  await incident(a, start + 500, start + 2000)
  await incident(a, end - 1000, end + 1000)
  await incident(a, end, now)
  await incident(b, end - day, null)
  await metrics.purge(now, 1)

  const report = await f.api<MonthlyReport>('/reports/monthly?month=2028-02&target=75')
  expect(report).toMatchObject({
    month: '2028-02',
    target: 75,
    from: start,
    to: end,
    inProgress: false,
    overall: {
      samples: 4,
      successes: 3,
      uptime: 75,
      metTarget: true,
      incidents: 4,
      downtimeMs: day + 3000,
      budgetMs: 648_000_000,
      remainingMs: 561_597_000,
    },
    services: [
      {
        monitorId: a,
        name: 'A',
        uptime: 100,
        metTarget: true,
        incidents: 3,
        downtimeMs: 3000,
        budgetMs: 626_400_000,
        remainingMs: 626_397_000,
      },
      { monitorId: b, uptime: 0, metTarget: false, downtimeMs: day, remainingMs: -64_800_000 },
      { name: 'C', samples: 0, uptime: null, metTarget: null, budgetMs: null, remainingMs: null },
    ],
  })
  expect(JSON.stringify(report)).not.toContain('internal reason')
})

it('ends the current report at the read clock and never turns missing checks into 100% uptime', async () => {
  const { f, add, sample, incident } = await instance()
  const id = await add('New service', now - 100_000)
  await sample(id, now + 1, 1200, false)
  const empty = await f.api<MonthlyReport>('/reports/monthly')
  expect(empty).toMatchObject({
    month: '2028-03',
    from: end,
    to: now,
    inProgress: true,
    target: 99.9,
    overall: { samples: 0, uptime: null, metTarget: null, remainingMs: null },
  })
  await sample(id, now, 0)
  await incident(id, now - 3000, null)
  const { overall } = await f.api<MonthlyReport>('/reports/monthly')
  expect(overall).toMatchObject({
    samples: 1,
    successes: 1,
    metTarget: true,
    uptime: 100,
    downtimeMs: 3000,
    budgetMs: 100,
    remainingMs: -2900,
  })
  expect(await f.api('/reports/monthly?target=100')).toMatchObject({
    overall: { budgetMs: 0, remainingMs: -3000 },
  })
})

it('charges an ongoing incident across a silent month without inferring sample availability', async () => {
  const { f, add, incident } = await instance()
  const id = await add('Offline')
  await incident(id, start - 1000, null)
  expect(await f.api('/reports/monthly?month=2028-02')).toMatchObject({
    retentionLimited: false,
    overall: {
      samples: 0,
      uptime: null,
      metTarget: null,
      incidents: 1,
      downtimeMs: 29 * day,
      budgetMs: 2_505_600,
    },
  })
  expect(await f.api('/reports/monthly?month=2025-01')).toMatchObject({
    retentionLimited: true,
    services: [],
  })
})

it('rounds the time budget at a half millisecond and clips incidents at service creation', async () => {
  const { f, add, incident } = await instance()
  const id = await add('Clock shift', now - 500)
  await incident(id, now - 1000, null)
  expect(await f.api('/reports/monthly?target=99.9')).toMatchObject({
    overall: { budgetMs: 1, downtimeMs: 500, remainingMs: -499 },
  })
})

it('computes exact nearest ranks from all retained checks within the rolling day', async () => {
  const { f, add, sample } = await instance()
  const id = await add('API')
  const other = await add('Worker')
  await sample(id, now - day - 1, 999)
  for (let n = 1; n <= 100; n++)
    await sample(id, n === 100 ? now : now - day + n - 1, n <= 95 ? 0 : n, n < 99)
  await sample(id, now + 1, 999)
  await sample(other, now, 500)
  const api = await f.api<ResponsePercentiles>('/percentiles?range=24h&monitorId=' + id)
  expect(api).toMatchObject({
    from: now - day,
    asOf: now,
    samples: 100,
    totalSamples: 100,
    firstAt: now - day,
    lastAt: now,
    p95Ms: 0,
    p99Ms: 99,
  })
  expect(await f.api('/percentiles')).toMatchObject({
    samples: 101,
    totalSamples: 101,
    p95Ms: 96,
    p99Ms: 100,
  })
})

it('compares retained raw coverage with the same UTC days as the charts after purging', async () => {
  const { f, add, sample, metrics } = await instance()
  const id = await add('API')
  await sample(id, end - 5 * day - 1, 300)
  await sample(id, end - 5 * day, 200)
  await sample(id, now - day, 123)
  await metrics.purge(now, 1)
  expect(await f.api('/percentiles?range=7d')).toMatchObject({
    from: end - 5 * day,
    totalSamples: 2,
    samples: 1,
    p95Ms: 123,
    p99Ms: 123,
    firstAt: now - day,
  })
  await metrics.purge(now + 1, 1)
  expect(await f.api('/percentiles?range=90d')).toMatchObject({
    totalSamples: 3,
    samples: 0,
    p95Ms: null,
    p99Ms: null,
    firstAt: null,
    lastAt: null,
  })
})

it('requires read access and rejects invalid ranges, IDs, months and targets', async () => {
  const { f } = await instance()
  for (const path of [
    '/reports/monthly?month=2028-00',
    '/reports/monthly?month=2028-04',
    '/reports/monthly?month=2028-2',
    '/reports/monthly?target=',
    '/reports/monthly?target=0',
    '/reports/monthly?target=100.1',
    '/reports/monthly?target=1e2',
    '/percentiles?range=3d',
    '/percentiles?monitorId=',
  ])
    expect((await f.request(path)).status, path).toBe(400)
  expect((await f.request('/percentiles?monitorId=' + randomUUID())).status).toBe(404)
  const viewer = { ...credentials, username: 'reader' }
  const token = await f.api<{ value: string }>('/tokens', 'POST', {
    name: 'write',
    scopes: ['monitors:write'],
  })
  for (const path of ['/reports/monthly', '/percentiles'])
    expect(
      (await f.request(path, 'GET', undefined, { authorization: 'Bearer ' + token.value })).status,
    ).toBe(403)
  await f.api('/users', 'POST', { ...viewer, role: 'viewer' })
  await f.api('/logout', 'POST', {})
  for (const path of ['/reports/monthly', '/percentiles'])
    expect((await f.request(path)).status).toBe(401)
  await f.api('/login', 'POST', viewer)
  for (const path of ['/reports/monthly', '/percentiles'])
    expect((await f.request(path)).status).toBe(200)
})

it.runIf(process.env.PULSE_TEST_POSTGRES)(
  'returns numeric monthly sums and exact ranks on PostgreSQL',
  async () => {
    const url = new URL(process.env.PULSE_TEST_POSTGRES!)
    const client = new pg.Client({ connectionString: url.href })
    const schema = 'pulse_reports_' + randomUUID().replaceAll('-', '')
    await client.connect()
    await client.query('CREATE SCHEMA ' + schema)
    onTestFinished(async () => {
      await client.query('DROP SCHEMA ' + schema + ' CASCADE')
      await client.end()
    })
    url.searchParams.set('options', '-csearch_path=' + schema)
    const { f, add, sample, incident } = await instance(url.href)
    const id = await add('Database')
    await sample(id, end, 100, false)
    await sample(id, now, 12)
    await sample(id, now + 1, 999)
    await incident(id, end - 1000, end + 500)
    expect(await f.api('/reports/monthly')).toMatchObject({
      overall: { samples: 2, successes: 1, uptime: 50, downtimeMs: 500 },
    })
    expect(await f.api('/percentiles?range=7d&monitorId=' + id)).toMatchObject({
      samples: 2,
      totalSamples: 2,
      p95Ms: 100,
      p99Ms: 100,
    })
  },
)
