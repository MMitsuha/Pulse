import { it, expect } from 'vitest'
import { fixture, credentials } from './helpers/app'
it('loads only explicitly activated reviewed extensions and gates their routes independently', async () => {
  const f = await fixture()
  try {
    await f.setup()
    expect(await f.api('/extensions')).toEqual([])
    expect((await f.request('/extensions/availability')).status).toBe(404)
    expect((await f.request('/plugins/not-reviewed', 'PUT', { enabled: true })).status).toBe(404)
    await f.api('/plugins/availability-report', 'PUT', { enabled: true, config: { range: '30d' } })
    expect((await f.api<{ rows: unknown[] }>('/extensions/availability')).rows).toHaveLength(30)
    await f.restart()
    expect(await f.api('/extensions')).toMatchObject([{ path: 'availability' }])
    await f.api('/plugins/availability-report', 'PUT', { enabled: false })
    expect(await f.api('/extensions')).toEqual([])
    await f.api('/plugins/availability-report', 'PUT', { enabled: true })
    await f.api('/users', 'POST', { ...credentials, username: 'reader', role: 'viewer' })
    await f.api('/login', 'POST', { ...credentials, username: 'reader' })
    expect(await f.api('/extensions')).toEqual([])
    expect((await f.request('/extensions/availability')).status).toBe(404)
    expect((await f.request('/plugins/availability-report', 'PUT', { enabled: true })).status).toBe(403)
  } finally {
    await f.close()
  }
})
