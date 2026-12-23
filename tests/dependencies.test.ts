import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { expect, it, onTestFinished } from 'vitest'
import type { MonitorSaved } from '../packages/types/src'
import { validateSnapshot } from '../plugins/backup/snapshot'
import { fixture } from './helpers/app'

const service = { name: 'API', provider: 'heartbeat' }
async function instance(databaseUrl?: string) {
  const f = await fixture({ databaseUrl })
  onTestFinished(() => f.close())
  await f.setup()
  await f.app.configure('scheduler', { enabled: false })
  const create = async (dependsOn?: string[]) =>
    (await f.api<MonitorSaved>('/monitors', 'POST', { ...service, dependsOn })).id
  return { ...f, create }
}

it('rejects invalid upstreams and cycles across multiple monitors, including on create', async () => {
  const f = await instance()
  const root = await f.create()
  const middle = await f.create([root])
  const child = await f.create([middle, root])
  const leaf = await f.create([child])
  for (const [dependsOn, error] of [
    [[randomUUID()], 'dependency_missing'],
    [[root], 'dependency_self'],
    [[child, child], 'dependency_duplicate'],
    [[leaf], 'dependency_cycle'],
    [['bad-id'], 'invalid_input'],
    [Array.from({ length: 21 }, () => randomUUID()), 'invalid_input'],
  ] as const) {
    const response = await f.request('/monitors/' + root, 'PUT', { ...service, dependsOn })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error })
  }
  const rejected = await f.request('/monitors', 'POST', { ...service, dependsOn: [randomUUID()] })
  expect(rejected.status).toBe(400)
  expect(await rejected.json()).toMatchObject({ error: 'dependency_missing' })
  expect(await f.api('/monitors')).toHaveLength(4)
})

it('keeps dependencies on legacy edits and protects references outside a bulk deletion', async () => {
  const f = await instance()
  const root = await f.create()
  const middle = await f.create([root])
  const child = await f.create([middle])
  const path = '/monitors/' + child
  await f.api(path, 'PUT', { ...service, name: 'Renamed' })
  expect(await f.api(path)).toMatchObject({ name: 'Renamed', dependsOn: [middle] })
  const remove = { action: 'delete', ids: [middle, root] }
  const response = await f.request('/monitors/bulk', 'POST', remove)
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ error: 'monitor_in_dependency' })
  expect(await f.api('/monitors')).toHaveLength(3)
  await f.api(path, 'PUT', { ...service, dependsOn: [] })
  expect(await f.api('/monitors/bulk', 'POST', remove)).toEqual({ affected: 2 })
  expect(await f.api(path)).toMatchObject({ dependsOn: [] })
})

it('round-trips dependencies in a backup and rejects invalid graphs independent of row order', async () => {
  const source = await instance()
  const root = await source.create()
  const child = await source.create([root])
  const passphrase = 'portable configuration passphrase'
  const backup = await source.api('/backup/export', 'POST', { passphrase })
  const target = await fixture()
  onTestFinished(() => target.close())
  await target.setup()
  const empty = { channels: [], policies: [], rules: [], templates: [], plugins: [], pages: [] }
  const validate = (dependsOn: string[]) =>
    validateSnapshot(
      {
        ...empty,
        monitors: [
          { ...service, id: child, dependsOn: [root] },
          { ...service, id: root, dependsOn },
        ],
      },
      target.app.ctx.get('manager')!,
    )
  expect(validate([]).monitors[0]).toMatchObject({ dependsOn: [root] })
  for (const ids of [[root], [randomUUID()], [child], [child, child]])
    expect(() => validate(ids)).toThrow('backup_reference_invalid')
  await target.api('/backup/restore', 'POST', { backup, passphrase, confirm: true, authorized: true })
  expect(await target.api('/monitors/' + child)).toMatchObject({ dependsOn: [root], status: 'PAUSED' })
})

it.runIf(process.env.PULSE_TEST_POSTGRES)(
  'serializes dependency edits and deletion on PostgreSQL',
  async () => {
    const url = new URL(process.env.PULSE_TEST_POSTGRES!)
    const client = new pg.Client({ connectionString: url.href })
    const schema = 'pulse_dependencies_' + randomUUID().replaceAll('-', '')
    await client.connect()
    await client.query('CREATE SCHEMA ' + schema)
    onTestFinished(async () => {
      await client.query('DROP SCHEMA ' + schema + ' CASCADE')
      await client.end()
    })
    url.searchParams.set('options', '-csearch_path=' + schema)
    const f = await instance(url.href)
    const a = await f.create(),
      b = await f.create(),
      c = await f.create()
    const link = (from: string, to: string) =>
      f.request('/monitors/' + from, 'PUT', { ...service, dependsOn: [to] })
    const edits = await Promise.all([link(a, b), link(b, a)])
    expect(edits.map((r) => r.status).sort()).toEqual([200, 400])
    expect(await edits.find((r) => !r.ok)!.json()).toMatchObject({ error: 'dependency_cycle' })
    const [edit, remove] = await Promise.all([
      link(a, c),
      f.request('/monitors/bulk', 'POST', { action: 'delete', ids: [c] }),
    ])
    expect([edit.status, remove.status]).toEqual(edit.ok ? [200, 409] : [400, 200])
    expect(await (edit.ok ? remove : edit).json()).toMatchObject({
      error: edit.ok ? 'monitor_in_dependency' : 'dependency_missing',
    })
  },
)
