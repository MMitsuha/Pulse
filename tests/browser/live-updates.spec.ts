import { test, expect } from './base'
import { credentials } from '../helpers/app'
import { randomUUID } from 'node:crypto'

const headers = { 'x-pulse-request': '1' }
test.beforeEach(async ({ pulse, page }) => {
  await pulse.app.configure('scheduler', { enabled: false })
  expect((await page.request.post(pulse.base + '/api/setup', { data: credentials })).ok()).toBeTruthy()
})
test('a selected monitor cannot silently rejoin a batch after leaving the visible filter', async ({
  pulse,
  page,
}) => {
  const path = pulse.base + '/api/monitors'
  const created = await page.request.post(path, {
    headers,
    data: { name: 'First', provider: 'heartbeat' },
  })
  const { id } = await created.json()
  await page.request.post(path, { headers, data: { name: 'Second', provider: 'heartbeat' } })
  await page.goto(pulse.base + '/monitors')
  await page.getByRole('combobox', { name: '状态', exact: true }).selectOption('PENDING')
  await page.getByLabel(/全选/).check()
  await expect(page.getByText('2 项已选')).toBeVisible()
  await page.getByRole('button', { name: '删除', exact: true }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  const action = (action: string) =>
    page.request.post(path + '/bulk', { headers, data: { action, ids: [id] } })
  expect((await action('pause')).ok()).toBeTruthy()
  await expect(page.getByText('1 项已选')).toHaveCount(1)
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 1500 })
  await action('resume')
  await expect(page.getByRole('checkbox', { name: '选择 First' })).toBeVisible()
  await expect(page.getByRole('checkbox', { name: '选择 First' })).not.toBeChecked()
  await expect(page.getByText('1 项已选')).toBeVisible()
})
test('a failed session refresh after a dropped connection keeps the draft until a real logout', async ({
  pulse,
  page,
}) => {
  const { user } = await (await page.request.get(pulse.base + '/api/session')).json()
  await page.goto(pulse.base + '/monitors')
  await expect(page.getByText('实时同步')).toBeVisible()
  await page.getByRole('button', { name: '添加监控' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('监控名称').fill('Pending edits')
  const url = pulse.base + '/api/session'
  await page.route(url, (route) => route.fulfill({ status: 503, json: { error: 'internal_error' } }))
  pulse.app.ctx.get('bus')!.emit('revoked', user.id)
  await expect(page.getByText('服务内部错误，请查看日志')).toHaveCount(1, { timeout: 6500 })
  await expect(dialog.getByLabel('监控名称')).toHaveValue('Pending edits', { timeout: 1500 })
  await page.unroute(url)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect(page.getByText('服务内部错误，请查看日志')).toHaveCount(0)
  await page.getByRole('button', { name: '添加监控' }).first().click()
  await page.request.post(pulse.base + '/api/logout', { headers, data: {} })
  await expect(page.getByRole('heading', { name: '登录 Pulse' })).toBeVisible()
  await expect(dialog).toHaveCount(0)
})
test('resolving the last incident on a filtered page moves to the previous page', async ({
  pulse,
  page,
}) => {
  const db = pulse.app.ctx.get('db')!
  const now = Date.now()
  await db.tx(async (q) => {
    for (let i = 0; i < 51; i++) {
      const id = randomUUID()
      await q.run(
        "INSERT INTO monitors(id,name,provider,definition,config,authorized_by,authorized_at,created_at,status,changed_at,due_at) VALUES(?,?,'http','{}','{}','owner',1,1,'DOWN',2,3)",
        [id, 'Store ' + i],
      )
      await q.run(
        "INSERT INTO incidents(id,monitor_id,status,severity,started_at,updated_at,failures,message,last_status) VALUES(?,?,'open','Warning',?,?,1,'timeout','DOWN')",
        [randomUUID(), id, now + i, now + i],
      )
    }
  })
  await page.goto(pulse.base + '/incidents')
  await page.getByRole('button', { name: '处理中 51' }).click()
  await page.getByRole('button', { name: '下一页' }).click()
  await page.getByRole('button', { name: /Store 0/ }).click()
  await page.getByRole('button', { name: '解决故障' }).click()
  await expect(page.getByText('手动解决')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: '处理中 50' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Store 50/ })).toBeVisible({ timeout: 1700 })
  await expect(page.getByText('没有故障记录')).toHaveCount(0)
})
