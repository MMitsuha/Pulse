import { it, expect, onTestFinished } from 'vitest'
import { fixture, credentials } from './helpers/app'
import type { MonitorSaved } from '../packages/types/src'
import { createRegionalProbe } from '../apps/pulse/src/regional'

async function setup() {
  const f = await fixture()
  onTestFinished(() => f.close())
  await f.setup()
  await f.app.configure('scheduler', { enabled: false })
  const spec = {
    name: 'Web',
    provider: 'http',
    allowPrivate: true,
    intervalSec: 15,
    group: 'Web',
    tags: ['Production'],
    config: {
      url: f.base + '/healthz',
      headers: { authorization: 'not-for-copy' },
      statusCodes: '200,204',
    },
  }
  const { id } = await f.api<MonitorSaved>('/monitors', 'POST', spec)
  return { f, id, spec, path: '/monitors/' + id }
}
it('two independent probe agents compare real loopback checks and never receive server credentials', async () => {
  const { f, path } = await setup()
  for (const [region, target] of [
    ['London', '/healthz'],
    ['Tokyo', '/api/not-a-route'],
  ]) {
    const { token } = await f.api<{ token: string }>(path + '/probes', 'POST', { region })
    const agent = await createRegionalProbe({
      server: f.base,
      token,
      provider: 'http',
      config: { url: f.base + target },
      allowedHosts: ['127.0.0.1'],
    })
    try {
      expect(await agent.run(new AbortController().signal)).toMatchObject({
        accepted: true,
        waitMs: 15000,
      })
    } finally {
      await agent.close()
    }
  }
  expect(await f.api(path + '/probes')).toMatchObject([
    { region: 'London', status: 'UP', samples: [{ ok: true, code: 200 }] },
    { region: 'Tokyo', status: 'DOWN', samples: [{ ok: false, code: 404 }] },
  ])
  expect(await f.api(path + '/results')).toEqual([])
})
it('saves reusable settings without copying endpoint secrets, network grants or monitor identity', async () => {
  const { f, id } = await setup()
  const template = await f.api('/monitor-templates', 'POST', { name: 'Fast check', monitorId: id })
  const list = await f.api('/monitor-templates')
  expect(list).toMatchObject([
    {
      id: template.id,
      name: 'Fast check',
      provider: 'http',
      intervalSec: 15,
      tags: ['Production'],
      config: { statusCodes: '200,204' },
    },
  ])
  expect(JSON.stringify(list)).not.toMatch(
    /not-for-copy|allowPrivate|allowReserved|127\.0\.0\.1|headers|windows|dependsOn/,
  )
  await f.api('/monitors/bulk', 'POST', { action: 'delete', ids: [id] })
  await f.restart()
  expect(await f.api('/monitor-templates')).toEqual(list)
  await f.api('/monitor-templates/' + template.id, 'DELETE')
  expect(await f.api('/monitor-templates')).toEqual([])
})
it('allows a probe to report only its own live lease and isolates regional failures from incidents', async () => {
  const { f, path, id, spec } = await setup()
  const { token, id: probeId } = await f.api(path + '/probes', 'POST', { region: 'Tokyo' })
  const acquire = () => f.api('/probe/claim', 'POST', { token, provider: 'http' })
  const { lease } = await acquire()
  expect(lease).toBeTruthy()
  expect((await acquire()).lease).toBeUndefined()
  const report = { token, lease, ok: false, latencyMs: 52, code: 503 }
  expect((await f.request('/probe/report', 'POST', { ...report, token: 'x'.repeat(43) })).status).toBe(
    401,
  )
  expect((await f.request('/probe/report', 'POST', { ...report, latencyMs: -1 })).status).toBe(400)
  await f.api('/probe/report', 'POST', report)
  expect((await f.request('/probe/report', 'POST', report)).status).toBe(409)
  const data = await f.api(path + '/probes')
  expect(data).toMatchObject([
    { region: 'Tokyo', status: 'DOWN', samples: [{ ok: false, latencyMs: 52, code: 503 }] },
  ])
  expect(JSON.stringify(data)).not.toContain(token)
  expect(await f.api(path + '/results')).toEqual([])
  expect(await f.api('/incidents')).toEqual([])
  expect((await f.request(path + '/probes', 'POST', { region: 'Tokyo' })).status).toBe(409)
  await f.api(path, 'PUT', {
    ...spec,
    config: { url: f.base + '/different', headers: { authorization: 'new' } },
  })
  expect((await acquire()).suspended).toBe(true)
  await f.api('/probes/' + probeId, 'DELETE')
  expect((await f.request('/probe/claim', 'POST', { token, provider: 'http' })).status).toBe(401)
  expect(JSON.stringify(await f.api('/audit'))).not.toContain(token)
  const viewer = { ...credentials, username: 'reader' }
  await f.api('/users', 'POST', { ...viewer, role: 'viewer' })
  await f.api('/login', 'POST', viewer)
  expect((await f.request(path + '/probes', 'POST', { region: 'UK' })).status).toBe(403)
  expect((await f.request('/monitor-templates', 'POST', { name: 'Test', monitorId: id })).status).toBe(
    403,
  )
  expect((await f.request('/monitor-templates')).status).toBe(403)
})
it('discards regional checks interrupted by pause or maintenance and rejects provider mismatches', async () => {
  const { f, id, path } = await setup()
  const { token } = await f.api(path + '/probes', 'POST', { region: 'Tokyo' })
  const claim = { token, provider: 'http' }
  expect((await f.request('/probe/claim', 'POST', { token, provider: 'dns' })).status).toBe(409)
  const { lease } = await f.api('/probe/claim', 'POST', claim)
  await f.api('/monitors/bulk', 'POST', { ids: [id], action: 'pause' })
  expect(await f.api('/probe/claim', 'POST', claim)).toMatchObject({ suspended: true })
  await f.api('/monitors/bulk', 'POST', { ids: [id], action: 'resume' })
  expect(
    (await f.request('/probe/report', 'POST', { token, lease, ok: true, latencyMs: 5 })).status,
  ).toBe(409)
  await f.api('/monitors/bulk', 'POST', {
    ids: [id],
    action: 'maintenance',
    window: { title: 'Work', durationSec: 600 },
  })
  expect(await f.api('/probe/claim', 'POST', claim)).toMatchObject({ suspended: true })
  expect(await f.api(path + '/probes')).toMatchObject([{ samples: [] }])
})
