import { expect, test } from './base'
import { credentials } from '../helpers/app'
import type { MonitorSaved } from '../../packages/types/src'

test.use({ colorScheme: 'dark', viewport: { width: 1330, height: 794 } })

test('filters leave the same inset for text and arrow and retain native selection', async ({
  page,
  pulse,
}, testInfo) => {
  const setup = await page.request.post(pulse.base + '/api/setup', { data: credentials })
  expect(setup.ok()).toBe(true)
  await page.goto(pulse.base + '/plugins')
  const type = page.getByLabel('插件类型')
  await expect(type).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: testInfo.outputPath('plugin-filters.png'), animations: 'disabled' })
  for (const select of [type, page.getByLabel('筛选插件')]) {
    const geometry = await select.evaluate((el) => {
      const style = getComputedStyle(el)
      return {
        appearance: style.appearance,
        paddingLeft: style.paddingLeft,
        paddingRight: style.paddingRight,
        image: style.backgroundImage,
        position: style.backgroundPosition,
      }
    })
    expect(geometry.appearance).toBe('none')
    expect(geometry.paddingLeft).toBe('12px')
    expect(parseFloat(geometry.paddingRight)).toBeGreaterThanOrEqual(34)
    expect(geometry.image).toContain('svg')
    expect(geometry.position).toContain('10px')
  }
  await type.selectOption('monitor')
  await expect(page.locator('main li').filter({ hasText: 'monitor-http' })).toBeVisible()
  await expect(page.locator('main li').filter({ hasText: 'notifier-webhook' })).toHaveCount(0)
  await page.getByLabel('浅色模式').click()
  await page.setViewportSize({ width: 375, height: 812 })
  await expect(page.locator('html')).not.toHaveClass(/dark/)
  await expect(type).toHaveValue('monitor')
  await page.screenshot({
    path: testInfo.outputPath('plugin-filters-mobile.png'),
    animations: 'disabled',
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
})

test('seven failed checks show seven real samples, with aligned details and usable mobile rows', async ({
  page,
  pulse,
}, testInfo) => {
  await page.request.post(pulse.base + '/api/setup', { data: credentials })
  await pulse.app.configure('scheduler', { enabled: false })
  const created = await page.request.post(pulse.base + '/api/monitors', {
    headers: { 'x-pulse-request': '1' },
    data: {
      name: 'Orders API',
      authorized: true,
      provider: 'http',
      config: { url: pulse.base + '/api/not-found' },
      intervalSec: 5,
    },
  })
  const { id } = (await created.json()) as MonitorSaved
  const ctx = pulse.app.ctx
  const now = Date.now()
  await ctx.get('db')!.run('UPDATE monitors SET due_at=? WHERE id=?', [now - 420000, id])
  for (let i = 0; i < 7; i++) {
    const at = now - 420000 + i * 60000
    const [job] = await ctx.get('monitors')!.claim(1, at)
    const sample = await ctx
      .get('providers')!
      .monitors.get('http')!
      .check({ ...job, now: at, signal: new AbortController().signal, network: ctx.get('network')! })
    await ctx.get('monitors')!.finish(job, sample, 1, at)
  }
  await page.goto(pulse.base + '/monitors/' + id)
  await expect(page.locator('main tbody tr')).toHaveCount(7)
  await page.waitForFunction(() => !!document.querySelector('[_echarts_instance_] svg'))
  await page.screenshot({
    path: testInfo.outputPath('detail-dark.png'),
    animations: 'disabled',
    fullPage: true,
  })
  const timeline = page.getByRole('group', { name: '检测记录' })
  await expect(timeline.getByRole('button')).toHaveCount(7)
  expect(await timeline.locator(':scope > [aria-hidden=true]').count()).toBe(0)
  await expect(page.locator('main tbody')).not.toContainText('等待检测')
  await page.getByRole('button', { name: '编辑监控', exact: true }).click()
  await page.screenshot({ path: testInfo.outputPath('monitor-edit.png'), animations: 'disabled' })
  await expect(page.getByText(/我确认拥有/)).toHaveCount(0)
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForFunction(() => {
    const el = document.querySelector('[_echarts_instance_] svg')
    return !!el && el.getBoundingClientRect().width < innerWidth
  })
  await page.screenshot({
    path: testInfo.outputPath('detail-mobile.png'),
    animations: 'disabled',
    fullPage: true,
  })
  const bounds = await page.locator('main tbody tr').first().boundingBox()
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(390)
})
