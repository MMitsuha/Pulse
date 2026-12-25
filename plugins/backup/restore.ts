import { randomUUID } from 'node:crypto'
import { Problem, type Database, type ProviderRegistry, type Vault } from '@pulse/sdk'
import { digest, secret, sealChannel } from '@pulse/server'
import type { Snapshot } from './snapshot'

// All other operational tables have cascading foreign keys to these roots.
// Existing accounts, the instance vault check and audit log must stay intact.
const businessTables = [
  'agents',
  'monitor_templates',
  'monitors',
  'notification_channels',
  'notification_templates',
  'notification_policies',
  'alert_rules',
  'status_pages',
  'plugin_configs',
  'deliveries',
]

export async function restoreSnapshot(
  db: Database,
  vault: Vault,
  providers: ProviderRegistry,
  data: Snapshot,
  actor: string,
) {
  const push = new Set(
    data.monitors.filter((m) => providers.monitors.get(m.provider)?.push).map((m) => m.id),
  )
  await db.tx(async (q) => {
    // SQLite starts BEGIN IMMEDIATE. On PostgreSQL, serialize the empty check with writers.
    if (db.dialect === 'postgres')
      await q.run('LOCK TABLE ' + businessTables.join(',') + ' IN SHARE ROW EXCLUSIVE MODE')
    for (const table of businessTables) {
      if (await q.one('SELECT 1 FROM ' + table + ' LIMIT 1'))
        throw new Problem(409, 'backup_target_not_empty')
    }
    const now = Date.now()
    for (const { id, name, intervalSec, autoSync } of data.agents)
      await q.run(
        'INSERT INTO agents(id,name,interval_sec,auto_sync,created_at,token_hash,created_by) VALUES(?,?,?,?,?,?,?)',
        [id, name, intervalSec, +autoSync, now, digest(secret()), actor],
      )
    for (const { id, ...preset } of data.monitorTemplates)
      await q.run('INSERT INTO monitor_templates(id,name,definition) VALUES(?,?,?)', [
        id,
        preset.name,
        JSON.stringify(preset),
      ])
    for (const { id, name, provider, enabled, config, network } of data.channels) {
      await q.run(
        'INSERT INTO notification_channels(id,name,provider,enabled,config,created_at) VALUES(?,?,?,?,?,?)',
        [id, name, provider, +enabled, sealChannel(vault, id, config, network), now],
      )
    }
    for (const { id, name, title, body, format } of data.templates) {
      await q.run('INSERT INTO notification_templates(id,name,title,body,format) VALUES(?,?,?,?,?)', [
        id,
        name,
        title,
        body,
        format,
      ])
    }
    for (const { id, name, ...definition } of data.policies) {
      await q.run('INSERT INTO notification_policies(id,name,definition) VALUES(?,?,?)', [
        id,
        name,
        JSON.stringify(definition),
      ])
    }
    for (const { id, name, provider, config, windows, ...definition } of data.monitors) {
      // Rotation requires a non-null hash. Discard the fresh key so nobody can push before rotation.
      await q.run(
        'INSERT INTO monitors(id,name,provider,definition,config,authorized_by,authorized_at,created_at,' +
          'status,paused,changed_at,due_at,heartbeat_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [
          id,
          name,
          provider,
          JSON.stringify(definition),
          vault.seal(config, 'monitor:' + id),
          actor,
          now,
          now,
          'PAUSED',
          1,
          now,
          now,
          push.has(id) ? digest(secret()) : null,
        ],
      )
      if (provider === 'agent')
        await q.run('INSERT INTO agent_monitors(monitor_id,agent_id,resource) VALUES(?,?,?)', [
          id,
          String(config.agentId),
          String(config.resource),
        ])
      for (const window of windows) {
        await q.run(
          'INSERT INTO maintenance_windows(id,monitor_id,title,starts_at,ends_at) VALUES(?,?,?,?,?)',
          [randomUUID(), id, window.title, window.startsAt, window.endsAt],
        )
      }
    }
    for (const { id, name, enabled, policyId, ...definition } of data.rules) {
      await q.run('INSERT INTO alert_rules(id,name,enabled,policy_id,definition) VALUES(?,?,?,?,?)', [
        id,
        name,
        +enabled,
        policyId,
        JSON.stringify(definition),
      ])
    }
    for (const { id, slug, title, published, ...definition } of data.pages) {
      await q.run(
        'INSERT INTO status_pages(id,slug,title,published,definition,updated_at) VALUES(?,?,?,?,?,?)',
        [id, slug, title, +published, JSON.stringify(definition), now],
      )
    }
    for (const { id, enabled, config } of data.plugins) {
      await q.run('INSERT INTO plugin_configs(id,enabled,config) VALUES(?,?,?)', [
        id,
        +enabled,
        vault.seal(config, 'plugin:' + id),
      ])
    }
  })
  return {
    agents: data.agents.length,
    monitors: data.monitors.length,
    heartbeats: push.size,
    channels: data.channels.length,
    templates: data.templates.length,
    policies: data.policies.length,
    rules: data.rules.length,
    pages: data.pages.length,
    plugins: data.plugins.length,
    restartRequired: data.plugins.length > 0,
  }
}
