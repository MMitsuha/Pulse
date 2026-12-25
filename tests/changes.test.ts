import { expect, it, onTestFinished } from 'vitest'
import { fixture, credentials } from './helpers/app'
import type { Monitor } from '@pulse/types'
it('validates monitor changes atomically, preserves secrets, detects conflicts and reconciles a manifest', async () => {
  const f = await fixture()
  onTestFinished(f.close)
  await f.setup()
  await f.app.configure('scheduler', { enabled: false })
  const docs = {
    yaml: 'apiVersion: pulse/v1\nkind: Monitor\nmetadata:\n  name: edge\n  group: Public\nspec:\n  type: http\n  target: https://fixture.test/secret\n  interval: 30\n  timeout: 10\n',
    revision: '1234567',
  }
  const plan = (body: object) =>
    f.api<{ fingerprint: string; changes: { action: string }[] }>('/monitors/plan', 'POST', body)
  const preview = await plan(docs)
  expect(await f.api('/monitors')).toEqual([])
  expect(preview.changes[0].action).toBe('create')
  expect(JSON.stringify(preview)).not.toContain('fixture.test')
  const apply = (body: object, fingerprint: string) =>
    f.api('/monitors/apply', 'POST', { ...body, fingerprint, authorized: true })
  await apply(docs, preview.fingerprint)
  expect((await plan(docs)).changes[0].action).toBe('unchanged')
  const [m] = await f.api<Monitor[]>('/monitors')
  expect(m).toMatchObject({ group: 'Public', intervalSec: 30, timeoutMs: 10000 })
  expect(JSON.stringify(await f.api('/audit'))).toContain('monitor.sync@1234567')
  const patch = { ids: [m.id], patch: { addTags: ['web'], intervalSec: 15, group: '' } }
  const edit = await plan(patch)
  await apply(patch, edit.fingerprint)
  expect(
    (
      await f.request('/monitors/apply', 'POST', {
        ...patch,
        fingerprint: edit.fingerprint,
        authorized: true,
      })
    ).status,
  ).toBe(409)
  expect(await f.api('/monitors/' + m.id)).toMatchObject({
    group: '',
    tags: ['web'],
    intervalSec: 15,
    configuredSecrets: ['url'],
  })
  const exported = await f.api<{ yaml: string }>('/monitors/export')
  expect(exported.yaml).not.toContain('fixture.test')
  expect((await plan(exported)).changes[0].action).toBe('unchanged')
  expect((await f.request('/monitors/plan', 'POST', { yaml: 'x: &x [*x]' })).status).toBe(400)
  await f.api('/users', 'POST', { ...credentials, username: 'viewer', role: 'viewer' })
  await f.api('/login', 'POST', { ...credentials, username: 'viewer' })
  expect((await f.request('/monitors/plan', 'POST', patch)).status).toBe(403)
})
