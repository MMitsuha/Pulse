import { readFile } from 'node:fs/promises'
import type { Incident } from '../../packages/types/src'
import { credentials } from '../helpers/app'
import { expect, test } from './base'

test('downloads fresh localized Markdown from incident details, including as a viewer on mobile', async ({
  page,
  pulse,
}) => {
  await pulse.setup()
  await pulse.app.configure('scheduler', { enabled: false })
  await pulse.api('/monitors', 'POST', {
    name: 'Orders API',
    provider: 'http',
    authorized: true,
    failureThreshold: 1,
    config: { url: pulse.base + '/healthz' },
  })
  const at = Date.now()
  const service = pulse.app.ctx.get('monitors')!
  const [job] = await service.claim(1, at)
  await service.finish(job, { ok: false, latencyMs: 3000, message: 'Check timed out' }, 1, at)
  await pulse.app.ctx.get('incidents')!.drain()
  const [{ id }] = await pulse.api<Incident[]>('/incidents')
  const path = '/incidents/' + id
  const dialog = page.getByRole('dialog')
  async function download(label: string) {
    const event = page.waitForEvent('download')
    await dialog.getByRole('button', { name: label }).click()
    const file = await event
    expect(file.suggestedFilename()).toBe('pulse-incident-' + id + '.md')
    return readFile(await file.path(), 'utf8')
  }
  const login = async (account: typeof credentials) => {
    expect((await page.request.post(pulse.base + '/api/login', { data: account })).ok()).toBe(true)
    await page.goto(pulse.base + '/incidents')
    await page.getByRole('button', { name: /Orders API/ }).click()
  }
  await login(credentials)
  await expect(dialog.getByText(/含内部备注/)).toBeVisible()
  const open = await download('下载复盘报告')
  expect(open).toContain('# 故障复盘报告')
  expect(open).toContain('尚未结束')
  expect(open).toContain('Check timed out')

  await pulse.api(path + '/resolve', 'POST', {})
  await pulse.api(path + '/notes', 'POST', { text: '已完成回滚' })
  const viewer = { ...credentials, username: 'reader' }
  await pulse.api('/users', 'POST', { ...viewer, role: 'viewer' })
  await page.context().clearCookies()
  await page.addInitScript(() => localStorage.setItem('pulse-locale', 'en'))
  await page.setViewportSize({ width: 375, height: 812 })
  await login(viewer)
  await expect(dialog.getByText(/Includes internal notes/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Add note' })).toHaveCount(0)
  const resolved = await download('Download report')
  expect(resolved).toContain('# Incident report')
  expect(resolved).toContain('Resolved by | admin')
  expect(resolved).toContain('已完成回滚')
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
})
