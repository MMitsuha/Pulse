import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { describe, expect, it, onTestFinished } from 'vitest'
import { credentials, fixture } from './helpers/app'
import { backupPlugin } from '../plugins/backup'
import { decrypt, encrypt } from '../plugins/backup/archive'
import { definePlugin, type PulsePlugin } from '../packages/sdk/src'
import type { MonitorSaved, User } from '../packages/types/src'

const passphrase = 'portable configuration passphrase'
const confirmed = { passphrase, confirm: true, authorized: true }

type Archive = Awaited<ReturnType<typeof encrypt>>

async function instance(extensions?: PulsePlugin[], databaseUrl?: string) {
  const f = await fixture({ extensions, databaseUrl })
  onTestFinished(() => f.close())
  if (!f.app.list().some((p) => p.id === backupPlugin.id)) await f.app.install(backupPlugin)
  return f
}

describe('portable configuration backups', () => {
  it('requires a local administrator session on both routes and keeps exports private', async () => {
    const f = await instance()
    const paths = ['/backup/export', '/backup/restore']
    for (const path of paths) expect((await f.request(path, 'POST', {})).status).toBe(401)
    await f.setup()
    const token = await f.api('/tokens', 'POST', { name: 'readonly', scopes: ['read'] })
    for (const path of paths) {
      const response = await f.request(path, 'POST', {}, { authorization: 'Bearer ' + token.value })
      expect(response.status).toBe(403)
    }
    const response = await f.request('/backup/export', 'POST', { passphrase })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(await response.json()).toMatchObject({ format: 'pulse-config', version: 1 })
    const guest = { ...credentials, username: 'operator' }
    await f.api('/users', 'POST', { ...guest, role: 'operator' })
    await f.api('/login', 'POST', guest)
    for (const path of paths) expect((await f.request(path, 'POST', {})).status).toBe(403)
  })

  it('authenticates each archive and requires separate restore and target confirmations', async () => {
    const f = await instance()
    await f.setup()
    for (const value of ['short', ' '.repeat(12), 'x'.repeat(257)]) {
      expect((await f.request('/backup/export', 'POST', { passphrase: value })).status).toBe(400)
    }
    const backup = await f.api<{ ciphertext: string; salt: string; iv: string }>(
      '/backup/export',
      'POST',
      { passphrase },
    )
    const next = await f.api('/backup/export', 'POST', { passphrase })
    expect(backup.salt).not.toBe(next.salt)
    expect(backup.iv).not.toBe(next.iv)
    const changed = (backup.ciphertext.startsWith('A') ? 'B' : 'A') + backup.ciphertext.slice(1)
    for (const override of [
      { authorized: false },
      { confirm: false },
      { confirm: undefined },
      { passphrase: 'wrong passphrase' },
      { backup: { ...backup, ciphertext: changed } },
      { backup: { ...backup, tag: 'invalid' } },
      { backup: { ...backup, salt: backup.salt + '=' } },
      { backup: { ...backup, version: 2 } },
      { backup: { ...backup, cost: 512 } },
    ]) {
      const result = await f.request('/backup/restore', 'POST', { ...confirmed, backup, ...override })
      expect(result.status).toBe(400)
      expect(await result.text()).not.toContain(passphrase)
    }
    expect(await f.api('/backup/restore', 'POST', { ...confirmed, backup })).toMatchObject({
      monitors: 0,
      restartRequired: false,
    })
    expect(JSON.stringify(await f.api('/audit'))).not.toContain(passphrase)
  })

  it('re-seals credentials, pauses monitors, resets history and preserves only destination identities', async () => {
    const source = await instance()
    await source.setup()
    await source.api('/plugins/scheduler', 'PUT', {
      enabled: false,
      config: { concurrency: 3, tickMs: 800 },
    })
    await source.api('/plugins/availability-report', 'PUT', { enabled: true, config: { range: '30d' } })
    await source.api('/users', 'POST', { ...credentials, username: 'source-only', role: 'viewer' })
    await source.api('/tokens', 'POST', { name: 'source-token', scopes: ['read'] })
    const config = {
      url: 'https://example.test/private',
      headers: { authorization: 'private-monitor-token' },
    }
    const window = { title: 'Upgrades', startsAt: Date.now() + 3600000, endsAt: Date.now() + 7200000 }
    const { id } = await source.api<MonitorSaved>('/monitors', 'POST', {
      name: 'Origin',
      provider: 'http',
      allowReserved: true,
      config,
      authorized: true,
      windows: [window],
      tags: ['staging'],
    })
    const service = source.app.ctx.get('monitors')!
    const [job] = await service.claim(1, Date.now() + 1000)
    await service.finish(job, { ok: true, message: 'source-only result' }, 1, Date.now())
    const push = await source.api<MonitorSaved>('/monitors', 'POST', {
      name: 'Agent',
      provider: 'heartbeat',
      authorized: true,
    })
    await source.api('/monitor-templates', 'POST', { name: 'Staging template', monitorId: id })
    const { token: probeToken } = await source.api<{ token: string }>(
      '/monitors/' + id + '/probes',
      'POST',
      { region: 'Private region' },
    )
    await source.api('/status-pages', 'POST', {
      slug: 'internal',
      title: 'Service health',
      published: true,
      services: [{ monitorId: id, name: 'Site', group: 'Web' }],
    })
    const backup = await source.api<Archive>('/backup/export', 'POST', { passphrase })
    expect(JSON.stringify(backup)).not.toMatch(/private-monitor-token|example\.test|source-only|staging/)
    const contents = JSON.stringify(await decrypt(backup, passphrase))
    expect(contents).not.toMatch(
      /source-only|source-token|heartbeat_hash|password_hash|authorized_by|vault-check|checked_at/,
    )
    expect(contents).not.toContain(push.pushKey!)
    expect(contents).not.toContain(probeToken)
    expect(contents).not.toContain('Private region')
    const target = await instance()
    const admin = await target.api<User>('/setup', 'POST', { ...credentials, username: 'destination' })
    const result = await target.api('/backup/restore', 'POST', { ...confirmed, backup })
    expect(result).toMatchObject({ monitors: 2, heartbeats: 1, restartRequired: true })
    expect(await target.api('/users')).toEqual([admin])
    expect(await target.api('/session', 'GET', undefined, { cookie: source.cookie })).toMatchObject({
      user: null,
    })
    expect(await target.api('/tokens')).toEqual([])
    expect(await target.api('/monitor-templates')).toEqual(await source.api('/monitor-templates'))
    expect(await target.api('/monitors/' + id + '/probes')).toEqual([])
    expect(await target.api('/monitors/' + id)).toMatchObject({
      status: 'PAUSED',
      allowReserved: true,
      allowPrivate: false,
      windows: [window],
      tags: ['staging'],
      failures: 0,
      checkedAt: null,
      recent: [],
    })
    expect(await target.api('/monitors/' + id + '/results')).toEqual([])
    expect(await target.api('/status-pages')).toMatchObject([
      { slug: 'internal', published: true, services: [{ monitorId: id }] },
    ])
    const db = target.app.ctx.get('db')!
    const stored = await db.one<{ config: string; authorized_by: string }>(
      'SELECT config,authorized_by FROM monitors WHERE id=?',
      [id],
    )
    expect(stored?.authorized_by).toBe(admin.id)
    expect(stored?.config).not.toContain('private-monitor-token')
    expect(target.app.ctx.get('vault')!.open(stored!.config, 'monitor:' + id)).toMatchObject(config)
    expect(() => source.app.ctx.get('vault')!.open(stored!.config, 'monitor:' + id)).toThrow()
    expect((await target.request('/push/' + push.pushKey, 'POST')).status).toBe(404)
    const key = await target.api('/monitors/' + push.id + '/push-key', 'POST', {})
    expect(await target.api('/push/' + key.pushKey, 'POST')).toMatchObject({ accepted: true })
    expect(await target.app.ctx.get('monitors')!.claim(10, Date.now() + 86400000)).toEqual([])
    expect((await target.request('/extensions/availability')).status).toBe(404)
    expect((await target.request('/backup/restore', 'POST', { ...confirmed, backup })).status).toBe(409)
    await target.restart()
    expect(target.app.list().find((p) => p.id === 'scheduler')).toMatchObject({
      enabled: false,
      config: { concurrency: 3, tickMs: 800 },
    })
    expect(await target.api('/monitors/' + id)).toMatchObject({ status: 'PAUSED' })
    expect((await target.api<{ rows: unknown[] }>('/extensions/availability')).rows).toHaveLength(30)
  })

  it('preserves policy, rule, template and channel links without queuing any deliveries', async () => {
    const source = await instance()
    await source.setup()
    await source.api('/plugins/dispatcher', 'PUT', { enabled: false })
    const config = { url: 'https://example.test/notify', token: 'private-webhook-token' }
    const channel = await source.api<{ id: string }>('/channels', 'POST', {
      provider: 'webhook',
      name: 'Main',
      config,
    })
    const other = await source.api<{ id: string }>('/channels', 'POST', {
      provider: 'webhook',
      name: 'Other',
      enabled: false,
      config,
    })
    await source.api('/channels/' + channel.id + '/test', 'POST', {})
    expect(await source.api('/deliveries')).toHaveLength(1)
    const template = await source.api<{ id: string }>('/templates', 'POST', {
      name: 'On call',
      title: '{{monitor.name}}',
      body: '{{status}} {{message}}',
      format: 'markdown',
    })
    const policy = await source.api<{ id: string }>('/policies', 'POST', {
      name: 'Primary',
      channelIds: [channel.id],
      templateId: template.id,
      escalations: [{ afterSec: 600, channelIds: [other.id] }],
      repeatSec: 900,
    })
    const monitor = await source.api<MonitorSaved>('/monitors', 'POST', {
      name: 'Job',
      provider: 'heartbeat',
      authorized: true,
      policyId: policy.id,
    })
    const rule = await source.api('/rules', 'POST', {
      name: 'Escalate',
      policyId: policy.id,
      enabled: false,
      monitorIds: [monitor.id],
      minFailures: 4,
    })
    const backup = await source.api('/backup/export', 'POST', { passphrase })
    const target = await instance()
    await target.setup()
    const result = await target.api('/backup/restore', 'POST', { ...confirmed, backup })
    expect(result).toMatchObject({ channels: 2, rules: 1, templates: 1, policies: 1 })
    expect(await target.api('/rules')).toEqual([rule])
    expect(await target.api('/policies')).toEqual([policy])
    expect(await target.api('/templates')).toEqual([template])
    expect(await target.api('/monitors/' + monitor.id)).toMatchObject({
      policyId: policy.id,
      status: 'PAUSED',
    })
    expect(await target.api('/channels')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: channel.id, enabled: true, config: {} }),
        expect.objectContaining({ id: other.id, enabled: false, config: {} }),
      ]),
    )
    const db = target.app.ctx.get('db')!
    const row = await db.one<{ config: string }>('SELECT config FROM notification_channels WHERE id=?', [
      channel.id,
    ])
    expect(row?.config).not.toContain(config.token)
    expect(target.app.ctx.get('vault')!.open(row!.config, 'channel:' + channel.id)).toEqual(config)
    expect(await target.api('/deliveries')).toEqual([])
    expect(JSON.stringify(await target.api('/audit'))).not.toContain(config.token)
  })

  it('only restores known configurable plugins and defers their activation to restart', async () => {
    const plugin = definePlugin({
      id: 'local-service',
      name: 'Local service',
      version: '1',
      kind: 'service',
      inject: [],
      fields: [
        { type: 'secret', key: 'credential', required: true, label: { en: 'Credential', zh: '凭据' } },
      ],
      apply() {},
    })
    const source = await instance([plugin])
    await source.setup()
    const config = { credential: 'fixture-private-value' }
    await source.api('/plugins/local-service', 'PUT', { enabled: true, config })
    const backup = await source.api('/backup/export', 'POST', { passphrase })
    const untrusted = await instance()
    await untrusted.setup()
    const rejected = await untrusted.request('/backup/restore', 'POST', { ...confirmed, backup })
    expect(rejected.status).toBe(409)
    expect(await rejected.json()).toEqual({ error: 'backup_plugin_unavailable' })
    expect(await untrusted.app.ctx.get('db')!.all('SELECT id FROM plugin_configs')).toEqual([])
    const target = await instance([plugin])
    await target.setup()
    await target.api('/backup/restore', 'POST', { ...confirmed, backup })
    const current = () => target.app.list().find((p) => p.id === 'local-service')
    expect(current()?.state).toBe('DISABLED')
    const stored = await target.app.ctx
      .get('db')!
      .one<{ config: string }>('SELECT config FROM plugin_configs WHERE id=?', [plugin.id])
    expect(stored!.config).not.toContain(config.credential)
    expect(target.app.ctx.get('vault')!.open(stored!.config, 'plugin:' + plugin.id)).toEqual(config)
    await target.restart()
    expect(current()).toMatchObject({ enabled: true, state: 'ACTIVE', config: {} })
  })

  it('rejects invalid authenticated configuration before writing, including code and untrusted settings', async () => {
    const f = await instance()
    await f.setup()
    const snapshot = {
      monitors: [],
      templates: [],
      channels: [],
      rules: [],
      policies: [],
      pages: [],
      plugins: [],
    }
    for (const override of [
      { plugins: [{ id: 'auth', enabled: false, config: {} }] },
      { plugins: [{ id: 'scheduler', enabled: true, config: { concurrency: 0 } }] },
      { pages: [{ id: randomUUID(), slug: 'page', title: 'Page', published: true, script: 'ignored' }] },
      { pages: [{ id: randomUUID(), slug: 'page', title: 'Page', logo: 'data:image/png;base64,AAAA' }] },
      { templates: [{ id: randomUUID(), name: 'Broken', title: 'Title', body: '{{bad.variable}}' }] },
      { policies: [{ id: randomUUID(), name: 'Broken', channelIds: [randomUUID()] }] },
      { monitors: [{ id: randomUUID(), name: 'Broken', provider: 'http', config: { url: 'bad' } }] },
      { users: [] },
    ]) {
      const backup = await encrypt({ ...snapshot, ...override }, passphrase)
      const response = await f.request('/backup/restore', 'POST', { ...confirmed, backup })
      expect([400, 409]).toContain(response.status)
    }
    expect(await f.api('/monitors')).toEqual([])
    expect(await f.api('/status-pages')).toEqual([])
    expect(await f.app.ctx.get('db')!.all('SELECT id FROM plugin_configs')).toEqual([])
  })

  it('refuses oversized exports and bounds decoded section sizes before schema validation', async () => {
    const f = await instance()
    await f.setup()
    const backup = await encrypt({ monitors: Array(10001).fill(null) }, passphrase)
    expect((await f.request('/backup/restore', 'POST', { ...confirmed, backup })).status).toBe(413)
    const db = f.app.ctx.get('db')!
    await db.tx(async (q) => {
      for (let i = 0; i < 190; i++) {
        await q.run('INSERT INTO notification_templates(id,name,title,body,format) VALUES(?,?,?,?,?)', [
          randomUUID(),
          'Large',
          'Title',
          'x'.repeat(8000),
          'text',
        ])
      }
    })
    expect((await f.request('/backup/export', 'POST', { passphrase })).status).toBe(413)
  })

  it('rolls back earlier writes when a database write fails and accepts a clean retry', async () => {
    const source = await instance()
    await source.setup()
    await source.api('/monitors', 'POST', { provider: 'heartbeat', authorized: true, name: 'Heartbeat' })
    await source.api('/status-pages', 'POST', { slug: 'status', title: 'Status' })
    const backup = await source.api('/backup/export', 'POST', { passphrase })
    const target = await instance()
    await target.setup()
    const db = target.app.ctx.get('db')!
    await db.run(
      "CREATE TRIGGER fail_restore BEFORE INSERT ON status_pages BEGIN SELECT RAISE(ABORT,'fixture'); END",
    )
    const failed = await target.request('/backup/restore', 'POST', { ...confirmed, backup })
    expect(failed.status).toBe(500)
    expect(await failed.json()).toEqual({ error: 'backup_restore_failed' })
    expect(await target.api('/monitors')).toEqual([])
    await db.run('DROP TRIGGER fail_restore')
    expect(await target.api('/backup/restore', 'POST', { ...confirmed, backup })).toMatchObject({
      monitors: 1,
      pages: 1,
    })
  })

  it('protects saved plugin settings even when there are no monitors', async () => {
    const target = await instance()
    await target.setup()
    const backup = await target.api('/backup/export', 'POST', { passphrase })
    await target.api('/plugins/retention', 'PUT', { config: { retentionDays: 90 } })
    const result = await target.request('/backup/restore', 'POST', { ...confirmed, backup })
    expect(result.status).toBe(409)
    expect(await result.json()).toEqual({ error: 'backup_target_not_empty' })
    await target.restart()
    expect(target.app.list().find((p) => p.id === 'retention')?.config).toEqual({ retentionDays: 90 })
  })

  it.runIf(process.env.PULSE_TEST_POSTGRES)(
    'moves a configuration from SQLite through an isolated PostgreSQL schema and back',
    async () => {
      const source = await instance()
      await source.setup()
      const window = { title: 'Maintenance', startsAt: Date.now() + 60000, endsAt: Date.now() + 120000 }
      const { id } = await source.api<MonitorSaved>('/monitors', 'POST', {
        name: 'Service',
        provider: 'heartbeat',
        authorized: true,
        windows: [window],
      })
      const backup = await source.api('/backup/export', 'POST', { passphrase })
      const url = new URL(process.env.PULSE_TEST_POSTGRES!)
      const schema = 'pulse_backup_test_' + randomUUID().replaceAll('-', '')
      const client = new pg.Client({ connectionString: url.href })
      await client.connect()
      onTestFinished(() => client.end())
      await client.query('CREATE SCHEMA ' + schema)
      onTestFinished(async () => {
        await client.query('DROP SCHEMA ' + schema + ' CASCADE')
      })
      url.searchParams.set('options', '-csearch_path=' + schema)
      const postgres = await instance([], url.href)
      await postgres.setup()
      const restored = await postgres.api('/backup/restore', 'POST', { ...confirmed, backup })
      expect(restored).toMatchObject({ monitors: 1, heartbeats: 1 })
      expect(await postgres.api('/monitors/' + id)).toMatchObject({
        status: 'PAUSED',
        windows: [window],
      })
      expect((await postgres.request('/backup/restore', 'POST', { ...confirmed, backup })).status).toBe(
        409,
      )
      const second = await postgres.api('/backup/export', 'POST', { passphrase })
      const destination = await instance()
      await destination.setup()
      await destination.api('/backup/restore', 'POST', { ...confirmed, backup: second })
      expect(await destination.api('/monitors/' + id)).toMatchObject({
        status: 'PAUSED',
        windows: [window],
      })
    },
  )
})
