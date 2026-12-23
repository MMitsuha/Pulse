import { expect, test } from './base'
import { credentials } from '../helpers/app'
import { statusServiceLimit, type MonitorSaved, type StatusPage } from '../../packages/types/src'

test.beforeEach(async ({ page, pulse }) => {
  await pulse.setup()
  expect((await page.request.post(pulse.base + '/api/login', { data: credentials })).ok()).toBe(true)
})

test('group and all append only new monitors and preserve draft and saved aliases', async ({
  page,
  pulse,
}) => {
  const create = async (name: string, group: string) =>
    (await pulse.api<MonitorSaved>('/monitors', 'POST', { provider: 'heartbeat', name, group })).id
  const origin = await create('Internal origin', 'Core')
  const empty = await create('Jobs', '')
  const literal = await create('Cache', '未分组')
  const api = await create('API', 'Core')
  const mail = await create('Mail', 'Notifications')
  const saved = { monitorId: origin, name: '商店', group: '在线服务' }
  await pulse.api('/status-pages', 'POST', { title: '商店', slug: 'store', services: [saved] })
  await page.goto(pulse.base + '/status-pages')
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  const editor = page.getByRole('dialog')
  const groups = editor.getByLabel('监控分组')
  const addGroup = editor.getByRole('button', { name: '按分组添加' })
  const addAll = editor.getByRole('button', { name: '全部添加' })
  await expect(addAll).toContainText('+4')
  await editor.getByRole('button', { name: '添加服务' }).click()
  await editor.getByLabel('公开服务名').nth(1).fill('通知')
  await editor.getByLabel('公开分组').nth(1).fill('消息')
  await expect(editor.getByText(/请先为第 2 项选择监控/)).toBeVisible()
  await expect(addAll).toBeDisabled()
  await expect(addGroup).toBeDisabled()
  await editor.getByLabel('内部监控 2').selectOption(mail)
  await groups.selectOption({ label: '「Core」 (+1)' })
  await expect(addGroup).toContainText('+1')
  await addGroup.click()
  await expect(editor.getByLabel('内部监控 3')).toHaveValue(api)
  await expect(addGroup).toBeDisabled()
  await groups.selectOption({ label: '未分组 (+1)' })
  await addGroup.click()
  await expect(editor.getByLabel('内部监控 4')).toHaveValue(empty)
  await groups.selectOption({ label: '「未分组」 (+1)' })
  await expect(addGroup).toBeEnabled()
  await expect(addAll).toContainText('+1')
  await addAll.click()
  await expect(editor.getByLabel('内部监控 5')).toHaveValue(literal)
  await expect(editor.getByText(/本次新增 4 项/)).toBeVisible()
  await expect(addAll).toBeDisabled()
  await expect(addGroup).toBeDisabled()
  expect((await pulse.api<StatusPage[]>('/status-pages'))[0].services).toEqual([saved])
  await editor.getByLabel('公开分组').nth(4).fill('缓存')
  await editor.getByRole('button', { name: '保存草稿' }).click()
  await expect(editor).toHaveCount(0)
  expect((await pulse.api<StatusPage[]>('/status-pages'))[0].services).toEqual([
    saved,
    { monitorId: mail, name: '通知', group: '消息' },
    { monitorId: api, name: 'API', group: 'Core' },
    { monitorId: empty, name: 'Jobs', group: '未分组' },
    { monitorId: literal, name: 'Cache', group: '缓存' },
  ])
  expect((await pulse.request('/public/status/store')).status).toBe(404)
})

test('mobile add all requires safe public labels and publishes only reviewed fields', async ({
  page,
  pulse,
}) => {
  const privateName = 'https://private.example.test/health'
  const privateGroup = '10.0.0.7'
  const { id } = await pulse.api<MonitorSaved>('/monitors', 'POST', {
    provider: 'heartbeat',
    name: privateName,
    group: privateGroup,
  })
  const longGroup = 'X'.repeat(80)
  await pulse.api('/monitors', 'POST', { provider: 'heartbeat', name: 'Store', group: longGroup })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.goto(pulse.base + '/status-pages')
  await page.getByRole('button', { name: '切换为英文' }).click()
  await page.getByRole('button', { name: 'New status page' }).click()
  const editor = page.getByRole('dialog')
  await editor.getByLabel('Page title').fill('Service Health')
  await editor.getByLabel('Monitor group').selectOption({ label: `“${longGroup}” (+1)` })
  await editor.getByRole('button', { name: 'Add all' }).click()
  const name = editor.getByLabel('Public service name').first()
  await expect(name).toHaveValue('')
  await expect(editor.getByLabel('Public group').first()).toHaveValue('Ungrouped')
  await expect(editor.getByText(/Complete the public name or group for 1 service/)).toBeVisible()
  await expect(editor.getByRole('button', { name: 'Save draft' })).toBeInViewport({ ratio: 1 })
  expect(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await editor.getByRole('button', { name: 'Save draft' }).click()
  await expect(name).toBeFocused()
  await name.fill('Gateway')
  await editor.getByLabel('Public group').last().fill('Customer services')
  await editor.getByLabel('Publish publicly').check()
  await editor.getByRole('button', { name: 'Save and publish' }).click()
  await expect(editor).toHaveCount(0)
  const snapshot = await pulse.api('/public/status/service-health', 'GET', undefined, { cookie: '' })
  expect(snapshot.groups).toMatchObject([
    { name: 'Ungrouped', services: [{ name: 'Gateway' }] },
    { name: 'Customer services', services: [{ name: 'Store' }] },
  ])
  for (const value of [privateName, privateGroup, longGroup, id])
    expect(JSON.stringify(snapshot)).not.toContain(value)
})

test('a batch must fit in full, including at the service limit', async ({ page, pulse }) => {
  const monitors = Array.from({ length: statusServiceLimit + 1 }, (_, i) => ({
    id: String(i),
    name: 'Service ' + i,
    group: i === statusServiceLimit ? 'Extra' : 'Main',
  }))
  await page.route(pulse.base + '/api/monitors', (route) => route.fulfill({ json: monitors }))
  await page.goto(pulse.base + '/status-pages')
  await page.getByRole('button', { name: '新建状态页' }).click()
  const editor = page.getByRole('dialog')
  await expect(editor.getByRole('button', { name: '全部添加' })).toBeDisabled()
  await expect(editor.getByText(`还可添加 ${statusServiceLimit} 项。`, { exact: false })).toBeVisible()
  await editor.getByLabel('监控分组').selectOption({ label: `「Main」 (+${statusServiceLimit})` })
  await editor.getByRole('button', { name: '按分组添加' }).click()
  await expect(editor.getByLabel(/^内部监控 /)).toHaveCount(statusServiceLimit)
  await expect(editor.getByText(`已达到 ${statusServiceLimit} 项服务上限。`)).toBeVisible()
  await expect(editor.getByRole('button', { name: '添加服务' })).toBeDisabled()
  await expect(editor.getByRole('button', { name: '全部添加' })).toBeDisabled()
})
