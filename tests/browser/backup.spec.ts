import { readFile } from 'node:fs/promises'
import { test, expect } from './base'
import { credentials, fixture } from '../helpers/app'

test('an encrypted browser export can be restored to a different instance with its own key', async ({
  page,
  pulse,
}) => {
  const other = await fixture()
  try {
    const passphrase = 'independent backup passphrase'
    for (const app of [pulse, other]) {
      const r = await page.request.post(app.base + '/api/setup', { data: credentials })
      expect(r.ok()).toBeTruthy()
    }
    // Cookies are scoped by host, not by port. Authenticate separately on each origin.
    const login = async (base: string) => {
      const res = await page.request.post(base + '/api/login', { data: credentials })
      expect(res.ok()).toBe(true)
    }
    await login(pulse.base)
    const create = await page.request.post(pulse.base + '/api/monitors', {
      headers: { 'x-pulse-request': '1' },
      data: {
        name: 'Private task',
        provider: 'heartbeat',
        authorized: true,
        config: { graceSec: 3 },
      },
    })
    expect(create.ok()).toBe(true)
    await page.goto(pulse.base + '/settings')
    await page.getByRole('button', { name: '备份与恢复' }).click()
    await page.getByRole('button', { name: '导出加密备份' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('备份口令', { exact: true }).fill(passphrase)
    await dialog.getByLabel('确认备份口令').fill(passphrase)
    const downloading = page.waitForEvent('download')
    await dialog.getByRole('button', { name: '加密并下载' }).click()
    const backup = await downloading
    const path = await backup.path()
    const text = await readFile(path, 'utf8')
    expect(text).not.toContain('Private task')
    expect(JSON.parse(text).format).toBe('pulse-config')
    await login(other.base)
    await page.goto(other.base + '/settings')
    await page.getByRole('button', { name: '备份与恢复' }).click()
    await page.getByRole('button', { name: '恢复备份' }).click()
    await dialog.getByLabel('加密备份文件').setInputFiles(path)
    await dialog.getByLabel('备份口令', { exact: true }).fill(passphrase)
    await expect(dialog.getByRole('button', { name: '确认恢复' })).toBeDisabled()
    await dialog.getByRole('checkbox').nth(0).check()
    await dialog.getByRole('checkbox').nth(1).check()
    await dialog.getByRole('button', { name: '确认恢复' }).click()
    await expect(page.getByText('配置已恢复')).toBeVisible()
    await page.getByRole('link', { name: '监控', exact: true }).click()
    await expect(page.getByRole('link', { name: 'Private task' })).toBeVisible()
    await expect(page.getByText('已暂停', { exact: true }).last()).toBeVisible()
  } finally {
    await other.close()
  }
})
