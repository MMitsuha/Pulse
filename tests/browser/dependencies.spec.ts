import { expect, test } from './base'
import { credentials } from '../helpers/app'
import type { MonitorSaved } from '../../packages/types/src'

test('the dependency editor excludes self and cycles and saves or clears upstreams on mobile', async ({
  pulse,
  page,
}) => {
  await pulse.setup()
  await pulse.app.configure('scheduler', { enabled: false })
  await page.request.post(pulse.base + '/api/login', { data: credentials })
  const create = async (name: string, dependsOn?: string[]) =>
    (await pulse.api<MonitorSaved>('/monitors', 'POST', { provider: 'heartbeat', name, dependsOn })).id
  const api = await create('API')
  const web = await create('Web', [api])
  await create('Checkout', [web])
  const gateway = await create('Gateway')
  const database = await create('Database')
  const read = () => pulse.api('/monitors/' + api)
  await page.setViewportSize({ width: 375, height: 740 })
  await page.goto(pulse.base + '/monitors/' + api)
  const edit = page.getByRole('button', { name: '编辑监控' })
  const dialog = page.getByRole('dialog')
  const select = dialog.getByRole('combobox', { name: '上游监控' })
  const save = dialog.getByRole('button', { name: '保存修改' })
  await edit.click()
  await expect(select.getByRole('option', { name: 'Gateway' })).toHaveCount(1)
  await expect(select.getByRole('option', { name: 'API' })).toHaveCount(0)
  await expect(select.getByRole('option', { name: /Checkout/ })).toBeDisabled()
  await select.selectOption(gateway)
  await expect(select.getByRole('option', { name: 'Gateway' })).toHaveCount(0)
  await select.selectOption(database)
  await expect(dialog.getByRole('button', { name: '移除上游 Gateway' })).toBeVisible()
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await save.click()
  await expect(dialog).toHaveCount(0)
  expect(await read()).toMatchObject({ dependsOn: [gateway, database] })

  await page.reload()
  await edit.click()
  await dialog.getByRole('button', { name: '移除上游 Gateway' }).click()
  await dialog.getByRole('button', { name: '移除上游 Database' }).click()
  await save.click()
  await expect(dialog).toHaveCount(0)
  expect(await read()).toMatchObject({ dependsOn: [] })
})
