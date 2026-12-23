import { it, expect } from 'vitest'
import { alertFixture } from './helpers/alerts'
import type { StatusPage } from '../packages/types/src'

it('protects scoped rules from becoming global and keeps snapshots exportable after deleting a public service', async () => {
  const a = await alertFixture()
  try {
    const monitorId = await a.monitor('Gateway')
    const policy = await a.policy([await a.channel('alerts')])
    const rule = await a.rule(policy, { monitorIds: [monitorId] })
    const page = await a.f.api<StatusPage>('/status-pages', 'POST', {
      title: 'Status',
      slug: 'test',
      services: [{ monitorId, name: 'Website', group: 'Production' }],
    })
    const remove = { action: 'delete', ids: [monitorId] }
    expect((await a.f.request('/monitors/bulk', 'POST', remove)).status).toBe(409)
    await a.f.api('/rules/' + rule.id, 'DELETE')
    await a.f.api('/monitors/bulk', 'POST', remove)
    const [current] = await a.f.api<StatusPage[]>('/status-pages')
    expect(current.services).toEqual([])
    expect(current.updatedAt).toBeGreaterThan(page.updatedAt)
    expect((await a.f.request('/status-pages/' + page.id, 'PUT', page)).status).toBe(409)
    expect(
      (await a.f.request('/backup/export', 'POST', { passphrase: 'a different test password' })).status,
    ).toBe(200)
  } finally {
    await a.close()
  }
})
