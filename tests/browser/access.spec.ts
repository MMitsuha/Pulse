import { test, expect } from './base'
import { credentials } from '../helpers/app'
test('initialize, switch language and theme, refresh and sign out', async ({
  page,
  pulse,
}, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(pulse.base)
  await expect(page.getByRole('heading', { name: '创建管理员账户' })).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: testInfo.outputPath('setup.png') })
  await page.getByLabel('用户名').fill(credentials.username)
  await page.getByLabel('密码', { exact: true }).fill(credentials.password)
  await page.getByRole('button', { name: '创建账户' }).click()
  await expect(page.getByRole('heading', { name: '概览' })).toBeVisible()
  await expect(page.getByText('实时同步')).toBeVisible()
  await page.getByLabel('切换为英文').click()
  await page.getByLabel('Dark mode').click()
  await page.reload()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible()
  await page.setViewportSize({ width: 375, height: 812 })
  await page.getByLabel('Open navigation').click()
  await page.getByLabel('Sign out').click()
  await expect(page.getByRole('heading', { name: 'Sign in to Pulse' })).toBeVisible()
  await page.screenshot({ path: testInfo.outputPath('mobile-login.png') })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(errors).toEqual([])
})
