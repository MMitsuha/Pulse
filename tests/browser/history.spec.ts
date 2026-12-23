import { readFile } from 'node:fs/promises'
import { test, expect } from './base'
import { credentials } from '../helpers/app'
import type { MonitorSaved } from '../../packages/types/src'

test.beforeEach(async ({ page, pulse }) => {
  const initialized = await page.request.post(pulse.base + '/api/setup', { data: credentials })
  expect(initialized.ok()).toBe(true)
  await pulse.app.configure('scheduler', { enabled: false })
})

test('pages through checks and downloads only matching results across pages', async ({
  page,
  pulse,
}, info) => {
  const res = await page.request.post(pulse.base + '/api/monitors', {
    headers: { 'x-pulse-request': '1' },
    data: {
      name: 'Marketplace',
      authorized: true,
      provider: 'http',
      intervalSec: 5,
      config: { url: pulse.base + '/healthz' },
    },
  })
  const { id } = (await res.json()) as MonitorSaved
  const ctx = pulse.app.ctx
  const service = ctx.get('monitors')!
  const start = Date.now() - 54 * 60000
  await ctx.get('db')!.run('UPDATE monitors SET due_at=? WHERE id=?', [start, id])
  for (let n = 0; n < 53; n++) {
    const at = start + n * 60000
    const [job] = await service.claim(1, at)
    const sample = await ctx
      .get('providers')!
      .monitors.get('http')!
      .check({
        ...job,
        config: { url: pulse.base + (n ? '/api/not-found' : '/healthz') },
        now: at,
        signal: new AbortController().signal,
        network: ctx.get('network')!,
      })
    expect(sample.ok).toBe(n === 0)
    await service.finish(job, sample, 1, at)
  }
  await page.addInitScript(() => {
    localStorage.setItem('pulse-locale', 'en')
    localStorage.setItem('pulse-theme', 'dark')
  })
  await page.goto(pulse.base + '/monitors/' + id)
  const rows = page.locator('main tbody tr')
  await expect(rows).toHaveCount(50)
  const next = page.getByRole('button', { name: 'Next', exact: true })
  await next.click()
  await expect(rows).toHaveCount(3)
  await expect(rows.last()).toContainText('Passed')
  await page.getByLabel('Filter check results').selectOption('failed')
  await expect(rows).toHaveCount(50)
  await expect(page.getByText('Page 1', { exact: true })).toBeVisible()
  await page.getByLabel('Check history period').selectOption('1h')
  await expect(rows).toHaveCount(50)
  await next.click()
  await expect(rows).toHaveCount(2)
  await expect(next).toBeDisabled()
  await expect(rows.last().locator('time')).toHaveAttribute(
    'datetime',
    new Date(start + 60000).toISOString(),
  )
  const exportButton = page.getByRole('button', { name: 'Export CSV' })
  const file = page.waitForEvent('download')
  await exportButton.click()
  const download = await file
  expect(download.suggestedFilename()).toContain(id + '-failed-')
  const lines = (await readFile(await download.path(), 'utf8')).trim().split('\r\n')
  expect(lines).toHaveLength(53)
  expect(lines.slice(1).every((line) => line.includes('"failed"') && line.includes(',404,'))).toBe(true)
  await expect(page.getByText('Exported 52 checks')).toBeVisible()
  await page.setViewportSize({ width: 375, height: 812 })
  await exportButton.scrollIntoViewIfNeeded()
  await expect(page.getByText('Page 2', { exact: true })).toBeVisible()
  await page.screenshot({ path: info.outputPath('checks-mobile.png'), animations: 'disabled' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  expect(
    await page.locator('.detail-log .page-tabs').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBe(0)
  await page.getByRole('button', { name: 'Previous' }).click()
  await expect(rows).toHaveCount(50)
  await page.getByLabel('Filter check results').selectOption('retried')
  await expect(exportButton).toBeDisabled()
  await expect(page.getByText('No checks yet')).toBeVisible()
  await page.getByLabel('Filter check results').selectOption('passed')
  await expect(rows).toHaveCount(1)
  await expect(rows.first()).toContainText('Passed')
  await expect(next).toHaveCount(0)
})

test('filters incidents and preserves internal notes through resolution and viewer login', async ({
  page,
  pulse,
}, info) => {
  const post = (path: string, data: unknown) =>
    page.request.post(pulse.base + '/api' + path, { headers: { 'x-pulse-request': '1' }, data })
  const result = await post('/monitors', {
    name: 'Payment API',
    authorized: true,
    provider: 'http',
    failureThreshold: 1,
    severity: 'Critical',
    config: { url: pulse.base + '/api/not-found' },
  })
  expect(result.ok()).toBe(true)
  const ctx = pulse.app.ctx
  const at = Date.now()
  const [job] = await ctx.get('monitors')!.claim(1, at)
  const sample = await ctx
    .get('providers')!
    .monitors.get('http')!
    .check({ ...job, now: at, signal: new AbortController().signal, network: ctx.get('network')! })
  await ctx.get('monitors')!.finish(job, sample, 1, at)
  await ctx.get('incidents')!.drain()
  await page.goto(pulse.base + '/incidents')
  const search = page.getByLabel('搜索故障')
  await search.fill('unrelated')
  await expect(page.getByText('没有故障记录')).toBeVisible()
  await expect(search).toBeFocused()
  await search.fill('PAYMENT')
  await page.getByLabel('故障等级').selectOption('Warning')
  await expect(page.getByRole('button', { name: '处理中 0' })).toBeVisible()
  await page.getByLabel('故障等级').selectOption('Critical')
  await page.getByRole('button', { name: '处理中 1' }).click()
  const record = page.getByRole('button', { name: /Payment API/ })
  await record.click()
  const dialog = page.getByRole('dialog')
  const add = dialog.getByRole('button', { name: '添加备注' })
  const save = dialog.getByRole('button', { name: '保存备注' })
  const note = dialog.getByLabel('内部备注')
  await add.click()
  await note.fill('  ')
  await expect(save).toBeDisabled()
  await note.fill('已联系支付服务值班人员。')
  await save.click()
  await expect(dialog.getByText('内部备注 · admin')).toBeVisible()
  await dialog.getByRole('button', { name: '解决故障' }).click()
  await expect(dialog.getByText('手动解决')).toBeVisible()
  await add.click()
  await note.fill('回滚完成，准备复盘。')
  await save.click()
  await expect(dialog.getByText('回滚完成，准备复盘。')).toBeVisible()
  await page.setViewportSize({ width: 375, height: 812 })
  await page.screenshot({ path: info.outputPath('timeline-mobile.png'), animations: 'disabled' })
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await page.keyboard.press('Escape')
  await expect(record).toHaveCount(0)
  await page.getByRole('button', { name: '已解决 1' }).click()
  await expect(record).toBeVisible()
  const viewer = { ...credentials, username: 'reader' }
  expect((await post('/users', { ...viewer, role: 'viewer' })).ok()).toBe(true)
  await page.context().clearCookies()
  expect((await post('/login', viewer)).ok()).toBe(true)
  await page.goto(pulse.base + '/incidents')
  await record.click()
  await expect(dialog.getByText('已联系支付服务值班人员。')).toBeVisible()
  await expect(dialog.getByText('回滚完成，准备复盘。')).toBeVisible()
  await expect(add).toHaveCount(0)
})
