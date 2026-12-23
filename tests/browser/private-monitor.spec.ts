import { test, expect } from '@playwright/test'
import { fixture, credentials } from '../helpers/app'

test('an admin can grant and revoke private access from the form without a server allow-list', async ({
  page,
}, testInfo) => {
  const f = await fixture()
  try {
    await page.request.post(f.base + '/api/setup', { data: credentials })
    await page.goto(f.base + '/monitors')
    await page.getByRole('button', { name: '添加监控' }).click()
    const dialog = page.getByRole('dialog')
    const toggle = dialog.getByRole('switch', { name: '允许所有保留地址' })
    await expect(toggle).toHaveAttribute('aria-checked', 'false', { timeout: 2000 })
    await expect(dialog.getByRole('switch')).toHaveCount(1)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await dialog.getByLabel('监控类型').selectOption('heartbeat')
    await expect(toggle).toHaveCount(0)
    await dialog.getByLabel('监控类型').selectOption('http')
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    await dialog.getByLabel('监控名称').fill('Self check')
    await dialog.getByLabel('目标 URL').fill(f.base + '/healthz')
    await dialog.getByLabel('故障阈值').fill('1')
    await dialog.getByRole('button', { name: '创建监控' }).click()
    await page.getByRole('link', { name: 'Self check' }).click()
    await expect(page.getByText('内网地址未获准访问').first()).toBeVisible()
    await page.getByRole('button', { name: '编辑监控' }).click()
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await dialog.getByRole('button', { name: '更多配置' }).click()
    await expect(dialog.getByRole('button', { name: '保存修改' })).toBeInViewport()
    await dialog.getByRole('button', { name: '更多配置' }).click()
    await page.screenshot({ path: testInfo.outputPath('allow-private.png'), animations: 'disabled' })
    await dialog.getByRole('button', { name: '保存修改' }).click()
    await expect(page.getByText('HTTP 检测通过', { exact: true }).first()).toBeVisible()
    const settings = async () => (await (await page.request.get(f.base + '/api/monitors')).json())[0]
    expect(await settings()).toMatchObject({ allowPrivate: true, allowReserved: true })
    await page.reload()
    await page.setViewportSize({ width: 375, height: 760 })
    await page.getByRole('button', { name: '编辑监控' }).click()
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await page.screenshot({
      path: testInfo.outputPath('allow-private-mobile.png'),
      animations: 'disabled',
    })
    await toggle.click()
    await dialog.getByRole('button', { name: '保存修改' }).click()
    await expect(page.locator('main header').getByText('内网地址未获准访问')).toBeVisible()
    expect(await settings()).toMatchObject({ allowPrivate: false, allowReserved: false })
    await page.reload()
    await page.getByRole('button', { name: '编辑监控' }).click()
    await expect(toggle).toHaveAttribute('aria-checked', 'false')
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  } finally {
    await f.close()
  }
})

test('legacy private-only and reserved-only monitors both open with one fully enabled switch', async ({
  page,
}) => {
  const f = await fixture()
  try {
    await f.setup()
    await f.app.configure('scheduler', { enabled: false })
    await page.request.post(f.base + '/api/login', { data: credentials })
    for (const kind of ['allowPrivate', 'allowReserved'] as const) {
      const created = await f.api('/monitors', 'POST', {
        provider: 'tcp',
        name: kind,
        config: { host: '127.0.0.1', port: 3001 },
        [kind]: true,
      })
      const path = '/monitors/' + created.id
      await page.goto(f.base + path)
      await page.getByRole('button', { name: '编辑监控' }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('switch', { name: '允许所有保留地址' })).toHaveAttribute(
        'aria-checked',
        'true',
        { timeout: 1800 },
      )
      await expect(dialog.getByRole('switch')).toHaveCount(1)
      await dialog.getByRole('button', { name: '保存修改' }).click()
      await expect(dialog).toHaveCount(0)
      expect(await f.api(path)).toMatchObject({ allowPrivate: true, allowReserved: true })
      await page.getByRole('button', { name: '配置', exact: true }).click()
      await expect(page.getByText('允许所有保留地址', { exact: true })).toHaveCount(1)
    }
  } finally {
    await f.close()
  }
})
