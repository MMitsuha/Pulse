import { expect, test } from './base'
import { credentials } from '../helpers/app'

test('bulk selection never silently includes another page and a read-only account cannot edit', async ({
  page,
  pulse,
}) => {
  const setup = await page.request.post(pulse.base + '/api/setup', { data: credentials })
  expect(setup.ok()).toBe(true)
  const headers = { 'x-pulse-request': '1' }
  for (let i = 0; i < 41; i++) {
    const response = await page.request.post(pulse.base + '/api/monitors', {
      headers,
      data: {
        name: 'Scheduled ' + String(i).padStart(2, '0'),
        provider: 'heartbeat',
        intervalSec: 3600,
        authorized: true,
      },
    })
    expect(response.ok()).toBe(true)
  }
  await page.goto(pulse.base + '/monitors')
  await expect(page.getByText('1–40 / 41')).toBeVisible()
  await page.getByLabel(/选择本页/).check()
  await expect(page.getByText('40 项已选')).toBeVisible()
  await page.getByRole('button', { name: '下一页' }).click()
  await expect(page.getByText('40 项已选')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Scheduled 40' })).toBeVisible()
  await page.getByLabel(/选择本页/).check()
  await page.getByRole('button', { name: '暂停', exact: true }).first().click()
  await expect
    .poll(async () => {
      const items = (await (await page.request.get(pulse.base + '/api/monitors')).json()) as {
        status: string
      }[]
      return items.filter((m) => m.status === 'PAUSED').length
    })
    .toBe(1)
  const account = { ...credentials, username: 'reader' }
  await page.request.post(pulse.base + '/api/users', { headers, data: { ...account, role: 'viewer' } })
  await page.request.post(pulse.base + '/api/login', { data: account })
  await page.reload()
  await expect(page.getByRole('heading', { name: '监控' })).toBeVisible()
  await expect(page.getByRole('button', { name: '添加监控' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: '插件', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: '状态页面' })).toHaveCount(0)
})
