import { test, expect } from './base'
import { credentials } from '../helpers/app'

test('editing an existing policy keeps its saved template when options arrive after the form', async ({
  page,
  pulse,
}) => {
  await page.request.post(pulse.base + '/api/setup', { data: credentials })
  async function create(path: string, data: unknown) {
    const result = await page.request.post(pulse.base + '/api/' + path, {
      headers: { 'x-pulse-request': '1' },
      data,
    })
    expect(result.ok()).toBeTruthy()
    return ((await result.json()) as { id: string }).id
  }
  const channelId = await create('channels', {
    name: 'Dispatch',
    provider: 'webhook',
    config: { url: pulse.base + '/receiver' },
  })
  const templateId = await create('templates', {
    name: 'On call',
    title: '{{monitor.name}}',
    body: '{{status}}',
  })
  const until = Math.floor(Date.now() / 60000) * 60000 + 123456
  const policyId = await create('policies', {
    name: 'Support',
    channelIds: [channelId],
    templateId,
    silenceUntil: until,
  })
  await page.goto(pulse.base + '/alerts')
  await page.getByRole('button', { name: /通知策略/ }).click()
  await page.getByRole('button', { name: '编辑策略' }).click()
  const dialog = page.getByRole('dialog')
  const template = dialog.getByLabel('消息模板')
  await expect(template.locator('option')).toHaveCount(2)
  await expect(template).toHaveValue(templateId, { timeout: 1500 })
  await page.setViewportSize({ width: 375, height: 740 })
  await dialog.getByLabel('策略名称').fill('Support updated')
  await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeInViewport({
    timeout: 1600,
  })
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  const policies = await (await page.request.get(pulse.base + '/api/policies')).json()
  expect(policies).toMatchObject([
    { id: policyId, templateId, name: 'Support updated', silenceUntil: until },
  ])
  await page.getByRole('button', { name: '新建策略' }).click()
  await expect(dialog.getByRole('button', { name: '保存', exact: true })).toBeDisabled()
  await expect(dialog.locator('.animate-spin')).toHaveCount(0)
})
test('SMTP port and TLS suggest each other but preserve an explicit override', async ({
  page,
  pulse,
}) => {
  await page.request.post(pulse.base + '/api/setup', { data: credentials })
  await page.goto(pulse.base + '/notifications')
  await page.getByRole('button', { name: '添加渠道' }).click()
  const dialog = page.getByRole('dialog')
  const provider = dialog.getByLabel('渠道类型')
  await provider.selectOption('email')
  const port = dialog.getByLabel('端口', { exact: true })
  const secure = dialog.getByRole('checkbox', { name: '隐式 TLS' })
  await expect(port).toHaveValue('587')
  await port.fill('465')
  await expect(secure).toBeChecked()
  await secure.uncheck()
  await expect(port).toHaveValue('465')
  await provider.selectOption('webhook')
  await provider.selectOption('email')
  await secure.check()
  await expect(port).toHaveValue('465')
  await port.fill('2465')
  await secure.uncheck()
  await expect(port).toHaveValue('2465')
})
