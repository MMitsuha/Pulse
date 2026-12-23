import { expect, test } from './base'
import { credentials } from '../helpers/app'

test('previewing sample alerts never sends and switching languages persists per policy', async ({
  pulse,
  page,
}) => {
  await page.request.post(pulse.base + '/api/setup', { data: credentials })
  const channel = await page.request.post(pulse.base + '/api/channels', {
    headers: { 'x-pulse-request': '1' },
    data: { name: 'On-call', provider: 'webhook', config: { url: pulse.base + '/receiver' } },
  })
  expect(channel.ok()).toBeTruthy()
  await page.setViewportSize({ width: 375, height: 740 })
  await page.goto(pulse.base + '/notifications')
  await page.getByRole('button', { name: '消息模板' }).click()
  await page.getByRole('button', { name: '预览内置模板' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('[Critical] Checkout API · DOWN')).toBeVisible()
  await expect(dialog).not.toContainText('Group · Production')
  await dialog.getByLabel('预览 Telegram 格式').check()
  await expect(dialog).toContainText('Group · Production')
  await dialog.getByLabel('通知语言').selectOption('zh')
  await dialog.getByLabel('通知场景').selectOption('degraded')
  await expect(dialog.getByText('[警告] Checkout API · 降级')).toBeVisible()
  await expect(dialog).toContainText('分组 · Production')
  await expect(dialog).toContainText('响应耗时 2400 ms，超过阈值 1500 ms')
  await dialog.getByLabel('通知场景').selectOption('recovery')
  await expect(dialog).toContainText('恢复时间 · 2026-04-16 08:12:00 UTC')
  await dialog.getByLabel('通知场景').selectOption('resolved')
  await expect(dialog).toContainText('服务恢复情况未经确认')
  await expect(dialog).not.toContainText('服务已恢复')
  await dialog.getByRole('button', { name: '关闭' }).click()
  await page.getByRole('button', { name: '新建模板' }).click()
  await dialog.getByLabel('预览监控').selectOption('escalation')
  await dialog.getByLabel('消息正文').fill('{{kind}} · {{failures}} · {{incident.duration}}')
  await dialog.getByRole('button', { name: '预览', exact: true }).click()
  await expect(dialog.getByText('escalation · 11 · 10m 0s')).toBeVisible()
  await dialog.getByLabel('预览 Telegram 格式').check()
  await dialog.getByLabel('消息正文').fill('{{monitor.group}} · {{kind}}')
  await dialog.getByRole('button', { name: '预览', exact: true }).click()
  await expect(dialog.getByText('Production · escalation', { exact: true })).toBeVisible()
  expect(await (await page.request.get(pulse.base + '/api/deliveries')).json()).toEqual([])

  await page.goto(pulse.base + '/alerts')
  await page.getByRole('button', { name: /通知策略/ }).click()
  await page.getByRole('button', { name: '新建策略' }).click()
  await dialog.getByLabel('策略名称').fill('Support')
  await dialog.getByLabel('On-call').check()
  await expect(dialog.getByLabel('通知语言')).toHaveValue('en')
  await dialog.getByLabel('通知语言').selectOption('zh')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole('button', { name: '编辑策略' }).click()
  await expect(dialog.getByLabel('通知语言')).toHaveValue('zh')
})
