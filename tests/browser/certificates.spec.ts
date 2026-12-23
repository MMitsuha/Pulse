import { expect, test } from './base'
import { credentials } from '../helpers/app'
import type { MonitorSaved } from '../../packages/types/src'

test.beforeEach(async ({ pulse }) => {
  await pulse.setup()
  await pulse.app.configure('scheduler', { enabled: false })
})

test('certificate bands, failed checks and stale observations stay distinct on desktop and mobile', async ({
  pulse,
  page,
}, info) => {
  const account = { ...credentials, username: 'reader' }
  await pulse.api('/users', 'POST', { ...account, role: 'viewer' })
  expect((await page.request.post(pulse.base + '/api/login', { data: account })).ok()).toBe(true)
  const create = async (name: string, group = '') =>
    (
      await pulse.api<MonitorSaved>('/monitors', 'POST', {
        provider: 'tls',
        name,
        group,
        config: { host: 'private.example.test' },
      })
    ).id
  const expired = await create('Legacy')
  const soon = await create('Gateway', 'Edge')
  const paused = await create('Billing')
  const maintenance = await create('Mail')
  const healthy = await create('Archive')
  await create('Search')
  const readings = new Map([
    [soon, 7],
    [paused, 14],
    [maintenance, 30],
    [healthy, 90],
  ])
  const jobs = pulse.app.ctx.get('monitors')!
  const now = Date.now()
  for (const job of await jobs.claim(10, now)) {
    const message = job.id === expired ? 'Certificate expired' : 'Check timed out'
    const certificateDays = readings.get(job.id)
    await jobs.finish(
      job,
      certificateDays === undefined
        ? { ok: false, message }
        : { ok: true, message: 'Certificate valid', certificateDays },
      1,
      now,
    )
  }
  await pulse.api('/monitors/bulk', 'POST', { action: 'pause', ids: [paused] })
  await pulse.api('/monitors/bulk', 'POST', {
    action: 'maintenance',
    ids: [maintenance],
    window: { title: 'Deploy', durationSec: 3600 },
  })
  const retryAt = Date.now()
  await pulse.app.ctx.get('db')!.run('UPDATE monitors SET due_at=? WHERE id=?', [retryAt, soon])
  const [retry] = await jobs.claim(1, retryAt)
  await jobs.finish(retry, { ok: false, message: 'Check timed out' }, 1, retryAt)
  await create('Waiting')

  await page.goto(pulse.base)
  await page.getByRole('navigation').getByRole('link', { name: '证书到期' }).click()
  const rows = page.locator('main article')
  await expect(rows).toHaveCount(7)
  await expect(rows.first()).toContainText('Legacy')
  await expect(rows.filter({ hasText: 'Billing' })).toContainText('已暂停')
  await expect(rows.filter({ hasText: 'Mail' })).toContainText('维护中')
  await expect(rows.filter({ hasText: 'Search' })).toContainText('未知')
  await expect(rows.filter({ hasText: 'Waiting' })).toContainText('暂无记录')
  await expect(page.getByRole('main')).not.toContainText('private.example.test')
  for (const [label, name] of [
    ['7 天内', 'Gateway'],
    ['8–14 天', 'Billing'],
    ['15–30 天', 'Mail'],
  ]) {
    await page.getByRole('button', { name: new RegExp(label) }).click()
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toContainText(name)
  }
  await page.getByRole('button', { name: '清空筛选' }).click()
  await page.getByLabel('剩余期限排序').selectOption('desc')
  await expect(rows.first()).toContainText('Archive')
  await expect(rows.last()).toContainText('未知')
  await page.getByLabel('检测状态').selectOption('failed')
  await expect(rows).toHaveCount(3)
  await page.getByLabel('搜索监控或分组').fill('edge')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('数据陈旧')
  await expect(rows.first()).toContainText('检测失败')
  await page.getByRole('button', { name: '切换为英文' }).click()
  await page.getByLabel('Check status').selectOption('stale')
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(rows.first()).toContainText('Stale data')
  await expect(rows.first()).toContainText('7 days at check')
  await expect(rows.first()).toContainText('Check failed')
  await page.screenshot({ path: info.outputPath('certificates-mobile.png'), animations: 'disabled' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  const link = page.getByRole('link', { name: 'Gateway' })
  await expect(link).toHaveAttribute('href', '/monitors/' + soon)
  await link.click()
  await expect(page.getByRole('heading', { name: 'Gateway' })).toBeVisible()
})

test('the empty certificate list updates after a monitor is created or removed', async ({
  pulse,
  page,
}) => {
  expect((await page.request.post(pulse.base + '/api/login', { data: credentials })).ok()).toBe(true)
  await page.goto(pulse.base + '/certificates')
  await expect(page.getByText('实时同步')).toBeVisible()
  await expect(page.getByText('暂无 TLS 监控')).toBeVisible()
  const { id } = await pulse.api<MonitorSaved>('/monitors', 'POST', {
    name: 'Edge gateway',
    provider: 'tls',
    config: { host: 'example.test' },
  })
  await expect(page.getByRole('link', { name: 'Edge gateway' })).toBeVisible()
  await page.getByLabel('搜索监控或分组').fill('nobody')
  await expect(page.getByText('未找到匹配的 TLS 监控')).toBeVisible()
  await page.getByRole('button', { name: '清空筛选' }).click()
  await pulse.api('/monitors/bulk', 'POST', { ids: [id], action: 'delete' })
  await expect(page.getByText('暂无 TLS 监控')).toBeVisible()
})
