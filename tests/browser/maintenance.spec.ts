import { test, expect } from './base'
import { credentials } from '../helpers/app'
import { localDate } from '../../packages/web/src/lib/utils'
import type { Monitor } from '../../packages/types/src'

test('clearing expired windows frees draft capacity and preserves active and future plans', async ({
  pulse,
  page,
}) => {
  await pulse.setup()
  await pulse.app.configure('scheduler', { enabled: false })
  await page.request.post(pulse.base + '/api/login', { data: credentials })
  const now = Date.now()
  const active = { title: 'Active', startsAt: now - 60000, endsAt: now + 60000 }
  const future = { title: 'Next', startsAt: now + 120000, endsAt: now + 180000 }
  const expired = Array.from({ length: 48 }, (_, i) => ({
    title: 'Finished ' + i,
    startsAt: now - 120000,
    endsAt: now - 90000,
  }))
  const { id } = await pulse.api('/monitors', 'POST', {
    name: 'Database',
    provider: 'heartbeat',
    windows: [...expired, active, future],
  })
  const read = () => pulse.api<Monitor>('/monitors/' + id)
  await page.goto(pulse.base + '/monitors/' + id)
  const edit = page.getByRole('button', { name: '编辑监控' })
  const dialog = page.getByRole('dialog')
  const clear = dialog.getByRole('button', { name: /清理已结束时段.*48/ })
  const add = dialog.getByRole('button', { name: '添加时段' })
  await edit.click()
  await expect(add).toBeDisabled()
  await clear.click()
  await expect(dialog.getByLabel('维护名称')).toHaveCount(2)
  await expect(add).toBeEnabled()
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  expect((await read()).windows).toHaveLength(50)
  await edit.click()
  await clear.click()
  await dialog.getByRole('button', { name: '保存修改' }).click()
  await expect(dialog).toHaveCount(0)
  expect(await read()).toMatchObject({ status: 'MAINTENANCE', windows: [active, future] })
})

test('bulk maintenance preserves paused services and individual future windows and can end early', async ({
  page,
  pulse,
}, info) => {
  const headers = { 'x-pulse-request': '1' }
  await page.request.post(pulse.base + '/api/setup', { data: credentials })
  await pulse.app.configure('scheduler', { enabled: false })
  const path = pulse.base + '/api/monitors'
  const ids: string[] = []
  for (const name of ['Checkout', 'Inventory']) {
    const item = await page.request.post(path, {
      headers,
      data: { name, provider: 'heartbeat', intervalSec: 3600 },
    })
    expect(item.ok()).toBeTruthy()
    ids.push((await item.json()).id)
  }
  await page.request.post(path + '/bulk', { headers, data: { action: 'pause', ids: [ids[1]] } })
  const read = async () => (await (await page.request.get(path)).json()) as Monitor[]
  await page.goto(pulse.base + '/monitors')
  await page.getByLabel(/全选/).check()
  const manage = page.getByRole('button', { name: '安排维护' })
  const dialog = page.getByRole('dialog')
  await manage.click({ timeout: 2000 })
  await expect(dialog.getByText('Checkout', { exact: true })).toBeVisible()
  await expect(dialog.getByText('Inventory', { exact: true })).toBeVisible()
  await dialog.getByLabel('维护名称').fill('部署支付系统')
  await dialog.getByLabel('持续时间').selectOption('900')
  await dialog.getByRole('button', { name: '开始维护' }).click()
  await expect(dialog).toHaveCount(0)
  const rows = await read()
  expect(rows.map((m) => m.status)).toEqual(['MAINTENANCE', 'PAUSED'])
  expect(rows[0].windows).toEqual(rows[1].windows)
  expect(rows[0].windows[0].endsAt - rows[0].windows[0].startsAt).toBe(900000)
  await page.getByRole('link', { name: 'Checkout' }).click()
  await expect(page.getByText(/维护至/)).toBeVisible()
  await manage.click()
  await dialog.getByRole('button', { name: '指定时间' }).click()
  const start = Date.now() + 7200000
  await dialog.getByLabel('开始（本地时间）').fill(localDate(start))
  await dialog.getByLabel('结束（本地时间）').fill(localDate(start - 1000 * 60))
  const save = dialog.getByRole('button', { name: '保存计划' })
  await expect(save).toBeDisabled()
  await dialog.getByLabel('结束（本地时间）').fill(localDate(start + 3600000))
  await save.click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await read())[0].windows.length).toBe(2)
  await page.getByRole('link', { name: '全部监控' }).click()
  await page.getByLabel(/全选/).check()
  await manage.click()
  await dialog.getByRole('button', { name: '提前结束' }).click()
  await expect(dialog.getByRole('button', { name: '结束维护' })).toBeEnabled()
  await page.screenshot({ path: info.outputPath('maintenance-end.png'), animations: 'disabled' })
  await dialog.getByRole('button', { name: '结束维护' }).click()
  await expect(dialog).toHaveCount(0)
  const updated = await read()
  expect(updated.map((m) => m.status)).toEqual(['PENDING', 'PAUSED'])
  expect(updated[0].windows.at(-1)?.startsAt).toBe(Date.parse(localDate(start)))
  expect(updated[1].windows[0].endsAt).toBeLessThanOrEqual(Date.now())
  await page.getByRole('button', { name: '切换为英文' }).click()
  await page.getByLabel('Dark mode').click()
  await page.setViewportSize({ width: 375, height: 740 })
  await page.getByLabel(/Select all/).check()
  await page.getByRole('button', { name: 'Schedule maintenance' }).click()
  await dialog.getByRole('button', { name: 'Schedule', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Save schedule' })).toBeInViewport()
  await page.screenshot({ path: info.outputPath('maintenance-mobile.png'), animations: 'disabled' })
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
})

test('viewers cannot schedule maintenance from the list or detail', async ({ page, pulse }) => {
  await pulse.setup()
  const { id } = await pulse.api('/monitors', 'POST', { provider: 'heartbeat', name: 'Backup jobs' })
  const guest = { ...credentials, username: 'reader' }
  await pulse.api('/users', 'POST', { ...guest, role: 'viewer' })
  await page.request.post(pulse.base + '/api/login', { data: guest })
  for (const suffix of ['', '/' + id]) {
    await page.goto(pulse.base + '/monitors' + suffix)
    await expect(page.getByText('Backup jobs', { exact: true }).first()).toBeAttached()
    await expect(page.getByRole('button', { name: '安排维护' })).toHaveCount(0)
  }
})

test('an editor opened before a batch change preserves remote maintenance or surfaces a true conflict', async ({
  pulse,
  page,
}) => {
  await pulse.setup()
  await pulse.app.configure('scheduler', { enabled: false })
  const { id } = await pulse.api('/monitors', 'POST', { provider: 'heartbeat', name: 'Original' })
  await page.request.post(pulse.base + '/api/login', { data: credentials })
  await page.goto(pulse.base + '/monitors/' + id)
  const edit = page.getByRole('button', { name: '编辑监控' })
  const dialog = page.getByRole('dialog')
  const save = dialog.getByRole('button', { name: '保存修改' })
  const plan = (title: string) =>
    pulse.api('/monitors/bulk', 'POST', {
      ids: [id],
      action: 'maintenance',
      window: { title, durationSec: 1800 },
    })
  await edit.click()
  await dialog.getByLabel('监控名称').fill('Renamed')
  await plan('Remote')
  await save.click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Renamed' })).toBeVisible()
  await expect(page.getByText(/维护至/)).toBeVisible()
  await edit.click()
  await dialog.getByLabel('维护名称').fill('Local')
  await plan('Second')
  await save.click()
  await expect(dialog.getByRole('alert')).toContainText('其他人已修改维护时段')
  await expect(dialog.getByLabel('维护名称')).toHaveValue('Local')
  const result = await pulse.api<Monitor>('/monitors/' + id)
  expect(result.windows.map((w) => w.title).sort()).toEqual(['Remote', 'Second'])
})
