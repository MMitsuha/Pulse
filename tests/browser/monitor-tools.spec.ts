import { test, expect } from './base'
import { credentials } from '../helpers/app'
import type { Monitor, MonitorSaved } from '../../packages/types/src'
test.beforeEach(async ({ pulse, page }) => {
  await pulse.setup()
  await pulse.app.configure('scheduler', { enabled: false })
  await page.request.post(pulse.base + '/api/login', { data: credentials })
})
test('copies a safe draft, reuses persisted presets and registers regional probes', async ({
  pulse,
  page,
}, info) => {
  const { id } = await pulse.api<MonitorSaved>('/monitors', 'POST', {
    name: 'Main',
    provider: 'http',
    group: 'Edge',
    intervalSec: 17,
    allowPrivate: true,
    allowReserved: true,
    config: { url: pulse.base + '/healthz', headers: { authorization: 'hidden' } },
  })
  await page.goto(pulse.base + '/monitors/' + id)
  const dialog = page.getByRole('dialog')
  await page.getByRole('button', { name: '复制监控' }).click()
  await expect(dialog.getByLabel('目标 URL')).toHaveValue('')
  await expect(dialog.getByRole('switch')).toHaveAttribute('aria-checked', 'false')
  await expect(dialog.getByLabel('检查间隔')).toHaveValue('17')
  await dialog.getByLabel('监控名称').fill('Copy')
  await dialog.getByLabel('目标 URL').fill(pulse.base + '/copy')
  await dialog.getByRole('button', { name: '创建监控' }).click()
  await expect(dialog).toHaveCount(0)
  const copy = (await pulse.api<Monitor[]>('/monitors')).find((m) => m.name === 'Copy')
  expect(copy).toMatchObject({
    group: 'Edge',
    intervalSec: 17,
    allowPrivate: false,
    allowReserved: false,
  })
  expect(copy?.configuredSecrets).not.toContain('headers')
  await page.getByRole('button', { name: '配置', exact: true }).click()
  await page.getByRole('button', { name: '另存为模板' }).click()
  await dialog.getByLabel('模板名称').fill('Edge listener')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: '添加探针' }).click()
  await dialog.getByLabel('地域名称').fill('Shanghai')
  await dialog.getByRole('button', { name: '创建探针' }).click()
  await expect(dialog.getByRole('button', { name: '我已保存' })).toBeVisible()
  const token = await dialog.getByRole('textbox').inputValue()
  expect(token).toHaveLength(43)
  await dialog.getByRole('button', { name: '我已保存' }).click()
  const { lease } = await pulse.api('/probe/claim', 'POST', { token, provider: 'http' })
  await pulse.api('/probe/report', 'POST', { token, lease, ok: true, latencyMs: 47, code: 200 })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.reload()
  await expect(page.getByText('Shanghai', { exact: true })).toBeVisible()
  await expect(page.getByText('47 ms', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await page.screenshot({ path: info.outputPath('regional.png'), fullPage: true })
  await page.goto(pulse.base + '/monitors')
  await page.getByRole('button', { name: '监控模板' }).click()
  await dialog.getByRole('button', { name: '使用模板' }).click()
  await expect(dialog.getByLabel('检查间隔')).toHaveValue('17')
  await expect(dialog.getByLabel('目标 URL')).toHaveValue('')
  await expect(dialog.getByLabel('监控名称')).toHaveValue('')
})
test('previews a weekly maintenance series and saves every occurrence', async ({ pulse, page }) => {
  const { id } = await pulse.api<MonitorSaved>('/monitors', 'POST', {
    name: 'Task',
    provider: 'heartbeat',
  })
  await page.goto(pulse.base + '/monitors/' + id)
  await page.getByRole('button', { name: '安排维护' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '指定时间' }).click()
  await dialog.getByLabel('重复频率').selectOption('weekly')
  await dialog.getByLabel('总次数').fill('3')
  await expect(dialog.getByText('共 3 次维护')).toBeVisible()
  await dialog.getByRole('button', { name: '保存计划' }).click()
  await expect(dialog).toHaveCount(0)
  const { windows } = await pulse.api<Monitor>('/monitors/' + id)
  expect(windows).toHaveLength(3)
  expect(windows[2].startsAt - windows[0].startsAt).toEqual(1209600000)
})

test('a copied draft survives the source leaving the filtered list', async ({ pulse, page }) => {
  const { id } = await pulse.api<MonitorSaved>('/monitors', 'POST', {
    name: 'Worker',
    provider: 'heartbeat',
  })
  await page.goto(pulse.base + '/monitors?status=PENDING')
  await page.getByRole('button', { name: '复制监控' }).click()
  const name = page.getByRole('dialog').getByLabel('监控名称')
  await name.fill('Other task')
  await pulse.api('/monitors/bulk', 'POST', { ids: [id], action: 'pause' })
  await expect(page.getByText('未找到匹配的监控')).toHaveCount(1)
  await expect(name).toHaveValue('Other task', { timeout: 1500 })
})
