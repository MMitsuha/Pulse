import { expect, test } from './base'
import { credentials } from '../helpers/app'
import type { MonitorSaved } from '../../packages/types/src'

test.beforeEach(async ({ pulse, page }) => {
  await pulse.setup()
  await pulse.app.configure('scheduler', { enabled: false })
  expect((await page.request.post(pulse.base + '/api/login', { data: credentials })).ok()).toBe(true)
})

test('overview links to an exact status and attention includes failures below threshold', async ({
  pulse,
  page,
}, info) => {
  const http = { provider: 'http', config: { url: pulse.base + '/healthz' }, intervalSec: 5 }
  const create = async (name: string, options: object) =>
    (await pulse.api<MonitorSaved>('/monitors', 'POST', { name, ...options })).id
  const down = await create('Gateway', { ...http, failureThreshold: 1 })
  const slow = await create('Catalog', http)
  const transient = await create('Payments', http)
  await create('Healthy', http)
  const pending = await create('Backups', { provider: 'heartbeat', intervalSec: 5 })
  await create('Waiting', { provider: 'heartbeat', intervalSec: 3600 })
  const jobs = pulse.app.ctx.get('monitors')!
  const now = Date.now()
  for (const job of await jobs.claim(10, now))
    await jobs.finish(job, { ok: true, message: 'OK' }, 1, now)
  for (const job of await jobs.claim(10, now + 6000)) {
    const ok = ![down, transient, pending].includes(job.id)
    await jobs.finish(
      job,
      { ok, degraded: job.id === slow, message: ok ? 'OK' : 'Failed' },
      1,
      now + 6000,
    )
  }
  await page.goto(pulse.base)
  const link = page.getByRole('link', { name: '故障 1', exact: true })
  await expect(link).toHaveAttribute('href', '/monitors?status=DOWN')
  await link.click()
  const status = page.getByRole('combobox', { name: '状态', exact: true })
  await expect(status).toHaveValue('DOWN')
  await expect(page.getByRole('link', { name: 'Gateway' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Catalog' })).toHaveCount(0)
  await status.selectOption('attention')
  await page.reload()
  await expect(status).toHaveValue('attention')
  await expect(page.locator('tbody tr')).toHaveCount(4)
  await expect(page.locator('tr').filter({ hasText: 'Payments' })).toContainText('失败 1/2')
  await expect(page.locator('tr').filter({ hasText: 'Backups' })).toContainText('待确认 1/2')
  await expect(page.getByRole('link', { name: 'Catalog' })).toBeVisible()
  await page.getByRole('checkbox', { name: '选择 Gateway' }).check()
  await page.getByLabel('筛选监控类型').selectOption('heartbeat')
  await expect(page.getByText('1 项已选')).toHaveCount(0)
  await expect(page.locator('tbody tr')).toHaveCount(1)
  await expect(page.getByRole('link', { name: 'Backups' })).toBeVisible()
  await page.getByRole('button', { name: '切换为英文' }).click()
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(page.getByRole('link', { name: 'Backups' })).toBeVisible()
  await expect(page.getByRole('img', { name: /1 failed in the last 1 check/ })).toBeVisible()
  await expect(page.getByRole('option', { name: 'Needs attention (1)' })).toHaveCount(1)
  await page.screenshot({ path: info.outputPath('attention-mobile.png'), animations: 'disabled' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page.getByRole('combobox', { name: 'Status' })).toHaveValue('')
  await expect(page.locator('article')).toHaveCount(6)
  await page.reload()
  await expect(page.getByRole('link', { name: 'Healthy' })).toBeVisible()
})

test('removed group and tag remain visible as filters until cleared, with no hidden selection', async ({
  pulse,
  page,
}) => {
  const service = { name: 'Jobs', provider: 'heartbeat' }
  const { id } = await pulse.api<MonitorSaved>('/monitors', 'POST', {
    ...service,
    group: 'Core',
    tags: ['primary'],
  })
  await pulse.api('/monitors', 'POST', { ...service, name: 'Other', group: 'Edge' })
  await page.goto(pulse.base + '/monitors')
  const group = page.getByRole('combobox', { name: '分组', exact: true })
  const tag = page.getByRole('combobox', { name: '标签', exact: true })
  await group.selectOption('Core')
  await tag.selectOption('primary')
  const jobs = page.getByRole('checkbox', { name: '选择 Jobs' })
  await jobs.check()
  await page.getByRole('button', { name: '删除', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await pulse.api('/monitors/' + id, 'PUT', service)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByText('未找到匹配的监控')).toBeVisible()
  await expect(group).toHaveValue('Core')
  await expect(tag).toHaveValue('primary')
  await page.getByRole('button', { name: '清空筛选' }).click()
  await expect(jobs).not.toBeChecked()
  await expect(page.getByRole('link', { name: 'Other' })).toBeVisible()
})

test('grouping separates literal group names from the localized empty group', async ({
  pulse,
  page,
}) => {
  for (const [name, group] of [
    ['Cache', '未分组'],
    ['Database', ''],
    ['Web', 'East  Zone'],
  ])
    await pulse.api('/monitors', 'POST', { name, provider: 'heartbeat', group })
  await page.goto(pulse.base + '/monitors')
  await page.getByLabel('按分组展示').check()
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(3)
  await page.getByRole('combobox', { name: '分组', exact: true }).selectOption('East  Zone')
  await expect(page.getByRole('link', { name: 'Web' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Cache' })).toHaveCount(0)
})
