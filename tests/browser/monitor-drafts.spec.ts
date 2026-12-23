import { test, expect } from './base'
import { credentials } from '../helpers/app'

test.beforeEach(async ({ page, pulse }) => {
  const setup = await page.request.post(pulse.base + '/api/setup', { data: credentials })
  expect(setup.ok()).toBeTruthy()
})

test('the first heartbeat created from Overview keeps its one-time URL after the empty state disappears', async ({
  page,
  pulse,
}) => {
  await page.goto(pulse.base)
  await page.getByRole('button', { name: '添加监控' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('监控名称').fill('Backup jobs')
  await dialog.getByLabel('监控类型').selectOption('heartbeat')
  await dialog.getByRole('button', { name: '创建监控' }).click()
  await expect(page.getByRole('link', { name: 'Backup jobs', includeHidden: true })).toHaveCount(1)
  await expect(dialog.getByRole('heading', { name: '心跳上报地址' })).toBeVisible({ timeout: 1800 })
  const location = await dialog.getByRole('textbox').inputValue()
  expect(location.startsWith(pulse.base + '/api/push/')).toBe(true)
  const push = await page.request.post(location)
  expect(push.ok()).toBe(true)
  await dialog.getByRole('button', { name: '我已保存' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Backup jobs' })).toBeVisible()
})

test('an active filter changing under the editor does not erase an unsaved draft', async ({
  page,
  pulse,
}) => {
  const headers = { 'x-pulse-request': '1' }
  const created = await page.request.post(pulse.base + '/api/monitors', {
    headers,
    data: { name: 'Billing', provider: 'heartbeat', intervalSec: 3600 },
  })
  const { id } = await created.json()
  await page.goto(pulse.base + '/monitors')
  await page.getByRole('combobox', { name: '状态', exact: true }).selectOption('PENDING')
  await page.getByRole('button', { name: '编辑监控' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('监控名称').fill('Billing nightly')
  const pause = await page.request.post(pulse.base + '/api/monitors/bulk', {
    headers,
    data: { action: 'pause', ids: [id] },
  })
  expect(pause.ok()).toBeTruthy()
  await expect(page.getByText('未找到匹配的监控')).toHaveCount(1)
  await expect(dialog.getByLabel('监控名称')).toHaveValue('Billing nightly', { timeout: 1500 })
  await dialog.getByRole('button', { name: '保存修改' }).click()
  await expect(dialog).toHaveCount(0)
  const saved = await page.request.get(pulse.base + '/api/monitors/' + id)
  expect(await saved.json()).toMatchObject({ name: 'Billing nightly', status: 'PAUSED' })
})

test('unrelated updates skip detail queries and transient failures keep the open editor', async ({
  page,
  pulse,
}) => {
  await pulse.app.configure('scheduler', { enabled: false })
  const create = async (name: string) => {
    const result = await page.request.post(pulse.base + '/api/monitors', {
      headers: { 'x-pulse-request': '1' },
      data: { name, provider: 'heartbeat', intervalSec: 3600 },
    })
    expect(result.ok()).toBe(true)
    return (await result.json()).id as string
  }
  const first = await create('First')
  const other = await create('Second')
  const detail = pulse.base + '/api/monitors/' + first
  const changed = (id: string) => pulse.app.ctx.get('bus')!.emit('changed', 'monitors', id)
  await page.goto(pulse.base + '/monitors/' + first)
  await page.getByRole('button', { name: '编辑监控' }).click()
  const title = page.getByRole('dialog').getByLabel('监控名称')
  await title.fill('New title')
  const loads: string[] = []
  await page.route(detail, async (route) => {
    loads.push(route.request().url())
    await route.fulfill({ status: 503, json: { error: 'internal_error' } })
  })
  // An unrelated topic in the same batch gives us a deterministic flush signal.
  const providers = page.waitForResponse(pulse.base + '/api/providers')
  changed(other)
  pulse.app.ctx.get('bus')!.emit('changed', 'plugins')
  await providers
  expect(loads).toHaveLength(0)
  changed(first)
  await expect(page.locator('main [role="alert"]')).toContainText('服务内部错误')
  await expect(title).toHaveValue('New title')
  await page.unroute(detail)
  changed(first)
  await expect(page.locator('main [role="alert"]')).toHaveCount(0)
  await expect(title).toHaveValue('New title')
})
