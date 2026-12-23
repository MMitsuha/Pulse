import { readFile } from 'node:fs/promises'
import { test, expect } from './base'
import { credentials } from '../helpers/app'
import type { MonitorSaved } from '../../packages/types/src'

test.beforeEach(async ({ page, pulse }) => {
  await pulse.setup()
  await pulse.app.configure('scheduler', { enabled: false })
  const viewer = { ...credentials, username: 'reader' }
  await pulse.api('/users', 'POST', { ...viewer, role: 'viewer' })
  expect((await page.request.post(pulse.base + '/api/login', { data: viewer })).ok()).toBe(true)
  const { id } = await pulse.api<MonitorSaved>('/monitors', 'POST', {
    name: 'API gateway',
    provider: 'http',
    config: { url: pulse.base + '/healthz' },
    intervalSec: 5,
  })
  await pulse.api('/monitors', 'POST', { name: 'Empty worker', provider: 'heartbeat' })
  const ctx = pulse.app.ctx
  const now = Date.now()
  const older = now - 45 * 86_400_000
  const db = ctx.get('db')!
  await db.run('UPDATE monitors SET due_at=?,created_at=? WHERE id=?', [now - 6000, older, id])
  // Only a daily aggregate survives for this check outside the raw retention window.
  await ctx.get('metrics')!.record(db, id, older, { ok: true, message: '', latencyMs: 5000 })
  const jobs = ctx.get('monitors')!
  for (const at of [now - 6000, now]) {
    const [job] = await jobs.claim(1, at)
    await jobs.finish(job, { ok: at === now, message: '', latencyMs: at === now ? 50 : 200 }, 1, at)
  }
})

test('viewers can change the monthly SLA, distinguish missing data and download the applied report', async ({
  pulse,
  page,
}, info) => {
  await page.goto(pulse.base + '/reports')
  await expect(page.getByRole('link', { name: 'API gateway' })).toBeVisible()
  await expect(page.getByText('未达标', { exact: true }).first()).toBeVisible()
  await page.getByRole('button', { name: '切换为英文' }).click()
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(page.getByText('No data', { exact: true }).first()).toBeVisible()
  const target = page.getByLabel('SLA target (%)')
  const download = page.getByRole('button', { name: 'Export CSV' })
  await target.fill('50')
  await expect(download).toBeDisabled()
  await page.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByText('Met', { exact: true }).first()).toBeVisible()
  const pending = page.waitForEvent('download')
  await download.click()
  const file = await pending
  const contents = await readFile(await file.path(), 'utf8')
  expect(contents).toContain('"API gateway"')
  expect(contents).toContain(',50,2,1,50,true,')
  expect(contents).toContain('"Empty worker"')
  await page.screenshot({ path: info.outputPath('reports-mobile.png'), animations: 'disabled' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await page.getByLabel('Month (UTC)').fill('2020-01')
  await page.getByRole('button', { name: 'Apply' }).click()
  await expect(page.getByText('No services in this month')).toBeVisible()
  await expect(download).toBeDisabled()
})

test('overall percentiles run on demand and monitor percentiles follow the chart period', async ({
  pulse,
  page,
}) => {
  const requests: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/percentiles?')) requests.push(request.url())
  })
  await page.goto(pulse.base)
  const show = page.getByRole('button', { name: '查看 P95 / P99' })
  await expect(show).toBeVisible()
  expect(requests).toHaveLength(0)
  await show.click()
  const panel = page.getByRole('region', { name: '响应时间分位数' })
  await expect(panel).toContainText('200 ms')
  await page.getByRole('link', { name: 'API gateway' }).click()
  await expect(page.getByRole('heading', { name: 'API gateway' })).toBeVisible()
  await expect(panel).toContainText('200 ms')
  await page.getByRole('button', { name: '90 天' }).click()
  await expect
    .poll(() => requests.some((url) => url.includes('range=90d') && url.includes('monitorId=')))
    .toBe(true)
  await expect(panel).toContainText('保留期内仅有 2 / 3 次原始检测')
  await expect(panel).toContainText('200 ms')
})
