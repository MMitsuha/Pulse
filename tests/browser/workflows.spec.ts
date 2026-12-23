import { createServer } from 'node:http'
import { once } from 'node:events'
import { test, expect } from './base'
import { credentials } from '../helpers/app'

test.beforeEach(async ({ page, pulse }) => {
  const res = await page.request.post(pulse.base + '/api/setup', { data: credentials })
  expect(res.ok()).toBe(true)
})
test('an operator can follow a real failure from rule through channel and recovery', async ({
  page,
  pulse,
}, testInfo) => {
  const errors: string[] = [],
    receipts: string[] = []
  let healthy = false
  const server = createServer(async (req, res) => {
    if (req.url === '/webhook') {
      let payload = ''
      for await (const chunk of req) payload += chunk
      receipts.push(JSON.parse(payload).title)
      res.end('ok')
    } else res.writeHead(healthy ? 200 : 503).end('gateway')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no_port')
  const url = 'http://127.0.0.1:' + address.port
  try {
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(pulse.base + '/notifications')
    const dialog = page.getByRole('dialog')
    await page.getByRole('button', { name: '添加渠道' }).click()
    await dialog.getByLabel('渠道名称').fill('On-call')
    await dialog.getByLabel('渠道类型').selectOption('webhook')
    await dialog.getByLabel('Webhook 地址').fill(url + '/webhook')
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await page.getByRole('button', { name: '测试发送' }).click()
    await expect.poll(() => receipts.length).toBe(1)
    await page.getByRole('button', { name: '消息模板' }).click()
    await page.getByRole('button', { name: '新建模板' }).click()
    await dialog.getByLabel('模板名称').fill('Short')
    await dialog.getByRole('button', { name: '预览', exact: true }).click()
    await expect(dialog.getByText(/‹severity›/)).toBeVisible()
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await page.getByRole('link', { name: '告警', exact: true }).click()
    await page.getByRole('button', { name: '新建策略' }).click()
    await dialog.getByLabel('策略名称').fill('Urgent')
    await dialog.getByLabel('On-call').check()
    await dialog.getByLabel('消息模板').selectOption({ label: 'Short' })
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await page.getByRole('button', { name: /告警规则/ }).click()
    await page.getByRole('button', { name: '新建规则' }).click()
    await dialog.getByLabel('规则名称').fill('API availability')
    await dialog.getByLabel('必须包含的所有标签').fill('prod')
    await page.screenshot({ path: testInfo.outputPath('rule-editor.png'), animations: 'disabled' })
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    await expect(page.getByText('API availability')).toBeVisible()
    const res = await page.request.post(pulse.base + '/api/monitors', {
      headers: { 'X-Pulse-Request': '1' },
      data: {
        name: 'Storefront',
        provider: 'http',
        config: { url: url + '/service' },
        tags: ['prod'],
        retries: 0,
        failureThreshold: 1,
        authorized: true,
      },
    })
    expect(res.ok()).toBe(true)
    const { id } = await res.json()
    await expect.poll(() => receipts.length).toBe(2)
    await page.getByRole('link', { name: '故障事件' }).click()
    await page.getByRole('button', { name: /Storefront/ }).click()
    await dialog.getByRole('button', { name: '确认并停止提醒' }).click()
    await expect(dialog.getByText('已确认').first()).toBeVisible()
    await page.keyboard.press('Escape')
    healthy = true
    await page.request.post(pulse.base + '/api/monitors/bulk', {
      headers: { 'X-Pulse-Request': '1' },
      data: { ids: [id], action: 'check' },
    })
    await expect.poll(() => receipts.length).toBe(3)
    expect(receipts[2]).toContain('UP')
    await expect(page.getByText('已解决', { exact: true })).toBeVisible()
    await page.getByRole('link', { name: '通知', exact: true }).click()
    await page.getByRole('button', { name: '投递记录' }).click()
    await page.getByRole('button', { name: /Storefront.*UP/ }).click()
    await dialog.getByRole('button', { name: '重新发送一次' }).click()
    await expect.poll(() => receipts.length).toBe(4)
    await dialog.getByRole('button', { name: '查看重发结果' }).click()
    await expect(dialog.getByText('手动重发', { exact: true })).toBeVisible()
    await dialog.getByRole('button', { name: '查看原投递' }).click()
    await expect(dialog.getByText('恢复通知', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByLabel('筛选渠道').selectOption({ label: 'On-call' })
    await page.getByLabel('通知类型').selectOption('manual')
    await page.getByLabel('投递状态').selectOption('sent')
    await expect(page.getByRole('button', { name: /Storefront.*UP/ })).toHaveCount(1)
    await page.getByLabel('投递状态').selectOption('failed')
    await expect(page.getByText('没有投递记录')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    server.closeAllConnections()
    server.close()
  }
})

test('manage status pages and render only public service names to signed-out users', async ({
  page,
  pulse,
}, testInfo) => {
  const result = await page.request.post(pulse.base + '/api/monitors', {
    headers: { 'X-Pulse-Request': '1' },
    data: {
      name: 'Private origin',
      provider: 'http',
      config: { url: pulse.base + '/healthz' },
      authorized: true,
    },
  })
  expect(result.ok()).toBeTruthy()
  const { id } = await result.json()
  await page.goto(pulse.base + '/status-pages')
  await page.getByRole('button', { name: '新建状态页' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('页面标题').fill('Customer status')
  await dialog.getByLabel('公开地址').fill('customer')
  await dialog.getByRole('button', { name: '添加服务' }).click()
  await dialog.getByLabel('内部监控 1').selectOption(id)
  await dialog.getByLabel('公开服务名').fill('Public gateway')
  await dialog.getByLabel('公开分组').fill('Production')
  await dialog.getByLabel('公开发布').check()
  await dialog.getByRole('button', { name: '保存并发布' }).click()
  await expect(dialog).toHaveCount(0)
  await page.context().clearCookies()
  await page.goto(pulse.base + '/status/customer')
  await expect(page.getByText('Public gateway')).toBeVisible()
  await expect(page.getByText('Private origin')).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('public.png'), fullPage: true })
  await page.setViewportSize({ width: 375, height: 810 })
  await page.getByRole('button', { name: '深色模式' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.screenshot({
    path: testInfo.outputPath('public-mobile.png'),
    fullPage: true,
    animations: 'disabled',
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('manage a trusted plugin and navigate its permission-checked report', async ({
  page,
  pulse,
}, testInfo) => {
  await page.goto(pulse.base + '/plugins')
  await page.getByLabel('搜索插件名称、ID 或依赖').fill('availability-report')
  await page.getByRole('button', { name: '启用', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('统计周期').selectOption('30d')
  await dialog.getByRole('button', { name: '启用插件' }).click()
  await page.getByRole('link', { name: '可用率报告' }).click()
  await expect(page.locator('main dd')).toHaveCount(30)
  await page.getByRole('link', { name: '插件', exact: true }).click()
  await page.getByLabel('搜索插件名称、ID 或依赖').fill('availability-report')
  await page.getByRole('button', { name: '停用', exact: true }).click()
  await dialog.getByRole('button', { name: '停用插件' }).click()
  await expect(page.getByRole('link', { name: '可用率报告' })).toHaveCount(0)
  await page.getByRole('link', { name: '设置' }).click()
  await page.getByRole('button', { name: 'API 令牌' }).click()
  await page.getByRole('button', { name: '创建令牌' }).click()
  await dialog.getByLabel('令牌名称').fill('observability')
  await dialog.getByRole('button', { name: '创建令牌' }).click()
  await expect(dialog.getByRole('heading', { name: '令牌已创建' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByText('observability')).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('settings.png') })
})
