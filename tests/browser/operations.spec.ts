import { test, expect } from './base'
import { credentials } from '../helpers/app'
import type { Monitor, MonitorSaved } from '../../packages/types/src'
test.beforeEach(async ({ page, pulse }) => {
  await pulse.setup()
  await pulse.app.configure('scheduler', { enabled: false })
  await page.request.post(pulse.base + '/api/login', { data: credentials })
})
test('topology labels fit their nodes and zooming out removes horizontal scrolling', async ({
  page,
  pulse,
}, info) => {
  const name = '上海区域支付网关可用性及订单队列积压延迟监控'
  const upstream = await pulse.api<MonitorSaved>('/monitors', 'POST', {
    name,
    group: 'WWWWWWWWWWWWWWWWWWWWWWW',
    provider: 'heartbeat',
  })
  await pulse.api('/monitors', 'POST', {
    name: 'Checkout API',
    provider: 'heartbeat',
    dependsOn: [upstream.id],
  })
  await page.setViewportSize({ width: 375, height: 740 })
  await page.goto(pulse.base + '/topology')
  const node = page.getByRole('button', { name, exact: true })
  await expect(node).toBeVisible()
  await page.screenshot({ path: info.outputPath('topology-labels.png'), animations: 'disabled' })
  const overflow = await node.evaluate((el) => {
    const right = el.querySelector('rect')!.getBoundingClientRect().right
    return Math.max(
      ...Array.from(el.querySelectorAll('text'), (t) => t.getBoundingClientRect().right - right),
    )
  })
  expect(overflow).toBeLessThanOrEqual(-8)
  await node.press('Enter')
  await expect(page.getByRole('link', { name })).toBeVisible()
  await page.getByRole('slider', { name: '缩放' }).press('Home')
  const panel = page.locator('main .panel').filter({ has: node })
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
})

test('plan and apply YAML, edit across pages, and show dependency impact', async ({
  page,
  pulse,
}, info) => {
  const root = await pulse.api<MonitorSaved>('/monitors', 'POST', {
    name: 'Database',
    provider: 'heartbeat',
  })
  await page.goto(pulse.base + '/monitors')
  await page.getByRole('button', { name: '导入与导出 YAML' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('YAML', { exact: true }).fill(
    JSON.stringify({
      apiVersion: 'pulse/v1',
      kind: 'Monitor',
      metadata: { name: 'Checkout' },
      spec: { type: 'http', target: pulse.base + '/healthz', dependsOn: [root.id] },
    }),
  )
  const preview = dialog.getByRole('button', { name: '预览变更' })
  const apply = dialog.getByRole('button', { name: '确认授权并应用' })
  await preview.click()
  await expect(apply).toBeVisible()
  expect(await pulse.api('/monitors')).toHaveLength(1)
  await apply.click()
  await dialog.getByRole('button', { name: '完成' }).click()
  await expect(page.getByRole('link', { name: 'Checkout' })).toBeVisible()
  await page.goto(pulse.base + '/topology')
  await page.getByRole('button', { name: 'Database', exact: true }).click()
  await expect(page.getByText(/潜在影响范围.*1/)).toBeVisible()
  for (const ext of ['SVG', 'PNG']) {
    const file = page.waitForEvent('download', { timeout: 5000 })
    await page.getByRole('button', { name: ext }).click()
    expect((await file).suggestedFilename()).toContain(ext.toLowerCase())
  }
  await page.setViewportSize({ width: 375, height: 760 })
  await page.screenshot({ path: info.outputPath('topology.png') })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  for (let n = 0; n < 39; n++)
    await pulse.api('/monitors', 'POST', { name: 'Job ' + n, provider: 'heartbeat' })
  await page.goto(pulse.base + '/monitors')
  await page.getByRole('button', { name: /跨页选择全部/ }).click()
  await page.getByRole('button', { name: '批量编辑' }).click()
  await dialog.getByLabel('添加标签').fill('team')
  await preview.click()
  await expect(apply).toBeEnabled()
  await apply.click()
  await expect(dialog).toContainText('已应用')
  expect((await pulse.api<Monitor[]>('/monitors')).every((m) => m.tags.includes('team'))).toBe(true)
  expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(1)
})
test('registers an agent, monitors a discovered systemd unit and edits flap detection', async ({
  page,
  pulse,
}, info) => {
  await page.goto(pulse.base + '/agents')
  await page.getByRole('button', { name: '添加服务器' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('服务器名称').fill('Workstation')
  await dialog.getByRole('button', { name: '保存' }).click()
  await expect(dialog.getByRole('button', { name: '我已保存' })).toBeVisible()
  const token = await dialog.getByRole('textbox').inputValue()
  await dialog.getByRole('button', { name: '我已保存' }).click()
  await pulse.api('/agents/report', 'POST', {
    token,
    host: { hostname: 'workstation', platform: 'linux', cpu: 8, memory: 42, uptimeSec: 300 },
    resources: [
      {
        name: 'Sync',
        kind: 'systemd',
        key: 'systemd:user:syncthing.service',
        detail: 'Linger disabled',
        status: 'DEGRADED',
      },
    ],
  })
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await expect(page.getByText(/Linger disabled/)).toBeVisible()
  expect(await page.locator('main').innerText()).not.toContain('undefined')
  await page.setViewportSize({ width: 375, height: 800 })
  await page.screenshot({ path: info.outputPath('agents.png'), fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await page.getByRole('button', { name: '加入监控' }).click()
  await page.getByRole('link', { name: '查看监控' }).click()
  await page.getByRole('button', { name: '编辑监控' }).click()
  await dialog.getByLabel('检测服务抖动').check()
  await dialog.getByLabel('状态变化次数').fill('6')
  await dialog.getByRole('button', { name: '保存修改' }).click()
  await expect(dialog).toHaveCount(0)
  expect(await pulse.api('/monitors')).toMatchObject([{ flap: { changes: 6 } }])
})
test('shows the HTTP waterfall for an actual recorded request', async ({ page, pulse }) => {
  const { id } = await pulse.api<MonitorSaved>('/monitors', 'POST', {
    name: 'Waterfall',
    provider: 'http',
    config: {
      url: pulse.base + '/healthz',
      journey: { assertions: { json: { path: 'status', op: 'eq', value: 'ok' } } },
    },
  })
  await pulse.app.configure('scheduler', { enabled: true })
  await page.goto(pulse.base + '/monitors/' + id)
  await page
    .getByText(/请求瀑布图/)
    .first()
    .click()
  await expect(page.getByText('TTFB', { exact: true }).first()).toBeVisible()
  await expect(page.locator('details').filter({ hasText: 'HTTP/1.1' }).first()).toContainText(
    '127.0.0.1',
  )
})
