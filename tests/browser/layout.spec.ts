import { expect, test } from './base'
import { credentials } from '../helpers/app'
test('localized routes fit tablet and mobile in both color schemes', async ({
  page,
  pulse,
}, testInfo) => {
  const failures: string[] = []
  page.on('pageerror', (error) => failures.push(error.message))
  const setup = await page.request.post(pulse.base + '/api/setup', { data: credentials })
  expect(setup.ok()).toBeTruthy()
  await pulse.app.configure('availability-report', { enabled: true })
  await page.goto(pulse.base)
  await page.getByRole('button', { name: '切换为英文' }).click()
  const pages = [
    'Overview',
    'Monitors',
    'Incidents',
    'Certificates',
    'Servers',
    'Topology',
    'SLA reports',
    'Alerts',
    'Notifications',
    'Status pages',
    'Plugins',
    'Settings',
    'Availability report',
  ]
  for (const [index, width] of [375, 820].entries()) {
    await page.setViewportSize({ width, height: 870 })
    if (index === 1) await page.getByLabel('Dark mode').click()
    for (const name of pages) {
      await page.getByRole('button', { name: 'Open navigation' }).click()
      await page.getByRole('navigation').getByRole('link', { name, exact: true }).click()
      await expect(
        page.getByRole('main').getByRole('heading', { level: 1, name, exact: true }),
      ).toBeVisible()
      await page.evaluate(() => document.fonts.ready)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      expect(overflow, name + ' at ' + width).toBeLessThanOrEqual(0)
      if (name === 'Settings') {
        const tabs = page.locator('.page-tabs')
        expect(await tabs.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
      }
      if (index === 0 || name === 'Plugins')
        await page.screenshot({
          path: testInfo.outputPath(name + '-' + width + '.png'),
          animations: 'disabled',
        })
    }
  }
  expect(failures).toEqual([])
})

test('mobile navigation keeps keyboard focus inside and restores it on Escape', async ({
  page,
  pulse,
}) => {
  await page.request.post(pulse.base + '/api/setup', { data: credentials })
  await page.setViewportSize({ width: 375, height: 740 })
  await page.goto(pulse.base)
  const trigger = page.getByRole('button', { name: '打开导航' })
  await trigger.press('Enter')
  const drawer = page.getByRole('dialog', { name: '导航' })
  await expect(drawer).toBeVisible()
  await expect(drawer.locator(':focus')).toHaveCount(1)
  await drawer.getByRole('button', { name: '退出登录' }).press('Tab')
  await expect(drawer.getByRole('link', { name: 'Pulse' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await trigger.click()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(drawer).toHaveCount(0)
  await expect(page.getByRole('navigation')).toBeVisible()
  await page.setViewportSize({ width: 375, height: 740 })
  await expect(page.getByRole('navigation')).toBeHidden()
})
