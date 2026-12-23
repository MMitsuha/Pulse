import { test, expect } from './base'
import { credentials } from '../helpers/app'

test('scopes advanced settings to one channel, resets provider changes, preserves secrets and revokes grants', async ({
  pulse,
  page,
}, info) => {
  await page.request.post(pulse.base + '/api/setup', { data: credentials })
  await page.goto(pulse.base + '/notifications')
  await page.getByRole('button', { name: '添加渠道' }).click()
  const modal = page.getByRole('dialog')
  const change = modal.getByLabel('渠道类型')
  const advanced = modal.getByRole('button', { name: /高级设置/ })
  const toggle = modal.getByRole('switch', { name: '允许所有保留地址' })
  const save = modal.getByRole('button', { name: '保存', exact: true })
  await change.selectOption('telegram')
  await advanced.click({ timeout: 2200 })
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await change.selectOption('webhook')
  if ((await advanced.getAttribute('aria-expanded')) === 'false') await advanced.click()
  await expect(toggle).not.toBeChecked()
  await modal.getByLabel('渠道名称').fill('On call')
  await modal.getByLabel('Webhook 地址').fill('https://fixture.example.test/events')
  await toggle.click()
  await expect(modal.getByRole('switch')).toHaveCount(1)
  await modal.getByLabel('代理服务器').selectOption('custom')
  await expect(save).toBeDisabled()
  await modal.getByLabel('代理地址').fill('https://proxy.example.test:3128')
  await page.setViewportSize({ width: 375, height: 740 })
  await expect(save).toBeInViewport()
  await modal.getByLabel('代理地址').scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('network-mobile.png'), animations: 'disabled' })
  expect(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy()
  await save.click()
  await expect(modal).toHaveCount(0)
  const read = async () => (await (await page.request.get(pulse.base + '/api/channels')).json())[0]
  const saved = await read()
  expect(saved.network).toMatchObject({
    allowFakeIp: true,
    allowReserved: true,
    allowPrivate: true,
    hasProxy: true,
  })
  expect(JSON.stringify(saved)).not.toContain('proxy.example.test')
  await page.setViewportSize({ width: 1360, height: 900 })
  await page.getByRole('button', { name: '编辑渠道' }).click()
  await advanced.click()
  await expect(toggle).toBeChecked()
  await expect(modal.getByLabel('代理地址')).toHaveValue('')
  await page.screenshot({ path: info.outputPath('network.png'), animations: 'disabled' })
  await toggle.click()
  await modal.getByLabel('代理服务器').selectOption('direct')
  await save.click()
  await expect(modal).toHaveCount(0)
  expect((await read()).network).toMatchObject({
    allowFakeIp: false,
    allowReserved: false,
    allowPrivate: false,
    hasProxy: false,
  })
  await page.getByRole('button', { name: '切换为英文' }).click()
  await page.getByRole('button', { name: 'Dark mode' }).click()
  await page.getByRole('button', { name: 'Edit channel' }).click()
  await modal.getByRole('button', { name: /Advanced settings/ }).click()
  await expect(modal.getByRole('switch', { name: 'Allow all reserved addresses' })).not.toBeChecked()
  await expect(modal.getByLabel('TLS verification')).toBeVisible()
})

test('a previously authorized Telegram channel displays on, enables all, and revokes all in one click', async ({
  pulse,
  page,
}) => {
  await pulse.setup()
  const spec = {
    name: 'Notify',
    provider: 'telegram',
    config: { token: '123456:temporary-test-fixture-only', chatId: '123' },
    network: { allowFakeIp: true },
  }
  await pulse.api('/channels', 'POST', spec)
  await page.request.post(pulse.base + '/api/login', { data: credentials })
  await page.goto(pulse.base + '/notifications')
  const dialog = page.getByRole('dialog')
  const edit = page.getByRole('button', { name: '编辑渠道' })
  const save = dialog.getByRole('button', { name: '保存', exact: true })
  const network = async () => (await pulse.api<{ network: unknown }[]>('/channels'))[0].network
  await edit.click()
  await dialog.getByRole('button', { name: /高级设置/ }).click()
  const toggle = dialog.getByRole('switch', { name: '允许所有保留地址' })
  await expect(toggle).toHaveAttribute('aria-checked', 'true', { timeout: 1800 })
  await expect(dialog.getByRole('switch')).toHaveCount(1)
  await save.click()
  await expect(dialog).toHaveCount(0)
  expect(await network()).toMatchObject({ allowFakeIp: true, allowPrivate: true, allowReserved: true })
  await edit.click()
  await dialog.getByRole('button', { name: /高级设置/ }).click()
  await toggle.click()
  await save.click()
  await expect(dialog).toHaveCount(0)
  expect(await network()).toMatchObject({
    allowFakeIp: false,
    allowPrivate: false,
    allowReserved: false,
  })
})
