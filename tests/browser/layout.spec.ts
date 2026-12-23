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
  await page.goto(pulse.base)
  await page.getByRole('button', { name: '切换为英文' }).click()
  const pages = [
    'Overview',
    'Monitors',
    'Incidents',
    'Alerts',
    'Notifications',
    'Status pages',
    'Plugins',
    'Settings',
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
      if (index === 0 || name === 'Plugins')
        await page.screenshot({
          path: testInfo.outputPath(name + '-' + width + '.png'),
          animations: 'disabled',
        })
    }
  }
  expect(failures).toEqual([])
})
