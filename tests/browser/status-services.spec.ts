import { test, expect } from './base'
import { credentials } from '../helpers/app'

test('public labels follow the selected monitor independently until customized', async ({
  page,
  pulse,
}, testInfo) => {
  await page.request.post(pulse.base + '/api/setup', { data: credentials })
  const headers = { 'x-pulse-request': '1' }
  const create = async (name: string, group: string) => {
    const result = await page.request.post(pulse.base + '/api/monitors', {
      headers,
      data: { name, group, provider: 'heartbeat' },
    })
    expect(result.ok()).toBe(true)
    return ((await result.json()) as { id: string }).id
  }
  const first = await create('Home API', 'home')
  const next = await create('网站 Frontend', 'Edge')
  const ungrouped = await create('Backup', '')
  await page.goto(pulse.base + '/status-pages')
  await page.getByRole('button', { name: '新建状态页' }).click()
  const editor = page.getByRole('dialog')
  await editor.getByLabel('页面标题').fill('Service Health')
  const add = editor.getByRole('button', { name: '添加服务' })
  await add.click()
  const select = editor.getByLabel('内部监控 1')
  const name = editor.getByLabel('公开服务名').first()
  const group = editor.getByLabel('公开分组').first()
  await select.selectOption(first)
  await expect(name).toHaveValue('Home API', { timeout: 1500 })
  await expect(group).toHaveValue('home')
  await page.screenshot({ path: testInfo.outputPath('public-labels.png'), animations: 'disabled' })
  await select.selectOption(next)
  await expect(name).toHaveValue('网站 Frontend')
  await expect(group).toHaveValue('Edge')
  await name.fill('Public gateway')
  await select.selectOption(ungrouped)
  await expect(name).toHaveValue('Public gateway')
  await expect(group).toHaveValue('未分组')
  await group.fill('home')
  await name.clear()
  await select.selectOption(next)
  await expect(name).toHaveValue('网站 Frontend')
  await expect(group).toHaveValue('home')
  await add.click()
  await editor.getByLabel('内部监控 2').selectOption(first)
  await expect(editor.getByRole('button', { name: '保存草稿' })).toBeInViewport({ ratio: 1 })
  await editor.getByRole('button', { name: '上移服务' }).last().click()
  await expect(name).toHaveValue('Home API')
  await expect(group).toHaveValue('home')
  await editor.getByLabel('公开发布').check()
  await editor.getByRole('button', { name: '保存并发布' }).click()
  await expect(editor).toHaveCount(0)
  const change = await page.request.put(pulse.base + '/api/monitors/' + first, {
    headers,
    data: { name: 'Renamed origin', group: 'Internal', provider: 'heartbeat' },
  })
  expect(change.ok()).toBe(true)
  await page.getByRole('button', { name: '编辑', exact: true }).click()
  await expect(name).toHaveValue('Home API')
  await expect(group).toHaveValue('home')
  const result = await page.request.get(pulse.base + '/api/public/status/service-health')
  expect(await result.json()).toMatchObject({
    groups: [{ name: 'home', services: [{ name: 'Home API' }, { name: '网站 Frontend' }] }],
  })
})

test('suggestions respect the public length limit and do not copy endpoint-shaped names', async ({
  page,
  pulse,
}) => {
  await page.request.post(pulse.base + '/api/setup', { data: credentials })
  const addMonitor = async (name: string) => {
    const response = await page.request.post(pulse.base + '/api/monitors', {
      headers: { 'x-pulse-request': '1' },
      data: { name, provider: 'heartbeat' },
    })
    expect(response.ok()).toBe(true)
    return ((await response.json()) as { id: string }).id
  }
  const internal = await addMonitor('https://internal.example.test/health')
  const long = await addMonitor('A'.repeat(99) + '🟢 API')
  const address = await addMonitor('::1')
  await page.goto(pulse.base + '/status-pages')
  await page.getByRole('button', { name: '切换为英文' }).click()
  await page.getByRole('button', { name: 'New status page' }).click()
  const editor = page.getByRole('dialog')
  await editor.getByRole('button', { name: 'Add service' }).click()
  const monitor = editor.getByLabel('Private monitor 1')
  const name = editor.getByLabel('Public service name')
  const group = editor.getByLabel('Public group')
  await monitor.selectOption(internal)
  await expect(name).toHaveValue('')
  await expect(group).toHaveValue('Ungrouped')
  await monitor.selectOption(long)
  await expect(name).toHaveValue('A'.repeat(99))
  await monitor.selectOption(address)
  await expect(name).toHaveValue('')
  await group.fill('Custom')
  await monitor.selectOption('')
  await expect(name).toHaveValue('')
  await expect(group).toHaveValue('Custom')
})
