import type { Database } from '@pulse/sdk'

const identity = [
  'CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  `CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin','operator','viewer')), created_at BIGINT NOT NULL)`,
  `CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at BIGINT NOT NULL)`,
  'CREATE INDEX sessions_by_expiry ON sessions(expires_at)',
  `CREATE TABLE api_tokens (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT UNIQUE NOT NULL, name TEXT NOT NULL, scopes TEXT NOT NULL, created_at BIGINT NOT NULL, expires_at BIGINT NOT NULL)`,
  `CREATE TABLE audit_log (id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, resource TEXT NOT NULL, at BIGINT NOT NULL)`,
  'CREATE INDEX audit_by_date ON audit_log(at)',
  'CREATE TABLE plugin_configs (id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, config TEXT NOT NULL)',
]
const monitoring = [
  `CREATE TABLE monitors (id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, definition TEXT NOT NULL,
    config TEXT NOT NULL, authorized_by TEXT NOT NULL, authorized_at BIGINT NOT NULL, created_at BIGINT NOT NULL,
    status TEXT NOT NULL, paused INTEGER NOT NULL DEFAULT 0, failures INTEGER NOT NULL DEFAULT 0,
    latency_ms INTEGER, message TEXT, checked_at BIGINT, changed_at BIGINT NOT NULL, due_at BIGINT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1, lease_until BIGINT, lease_id TEXT,
    heartbeat_hash TEXT UNIQUE, heartbeat_at BIGINT)`,
  'CREATE INDEX monitors_by_due ON monitors(paused, due_at, lease_until)',
  `CREATE TABLE maintenance_windows (id TEXT PRIMARY KEY, monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
    starts_at BIGINT NOT NULL, ends_at BIGINT NOT NULL, title TEXT NOT NULL, CHECK(ends_at>starts_at))`,
  'CREATE INDEX windows_by_monitor ON maintenance_windows(monitor_id,starts_at,ends_at)',
  `CREATE TABLE monitor_results (id TEXT PRIMARY KEY, monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
    at BIGINT NOT NULL, status TEXT NOT NULL, ok INTEGER NOT NULL, latency_ms INTEGER NOT NULL, message TEXT NOT NULL,
    code INTEGER, certificate_days INTEGER, attempts INTEGER NOT NULL)`,
  'CREATE INDEX results_by_monitor ON monitor_results(monitor_id,at)',
  'CREATE INDEX results_by_time ON monitor_results(at)',
  `CREATE TABLE metrics (monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
    period TEXT NOT NULL, bucket BIGINT NOT NULL, samples BIGINT NOT NULL, successes BIGINT NOT NULL,
    latency_sum BIGINT NOT NULL, latency_max INTEGER NOT NULL, PRIMARY KEY(monitor_id, period, bucket))`,
  'CREATE INDEX metrics_by_period ON metrics(period,bucket)',
]
function incidents(sequence: string) {
  return [
    `CREATE TABLE events (id ${sequence},monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, at BIGINT NOT NULL, payload TEXT NOT NULL, processed_at BIGINT)`,
    'CREATE INDEX events_to_process ON events(processed_at,id)',
    `CREATE TABLE incidents (id TEXT PRIMARY KEY, monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
    status TEXT NOT NULL, severity TEXT NOT NULL, started_at BIGINT NOT NULL, updated_at BIGINT NOT NULL,
    acknowledged_at BIGINT, acknowledged_by TEXT, ended_at BIGINT, resolved_by TEXT, failures INTEGER NOT NULL,
    message TEXT NOT NULL, last_status TEXT NOT NULL)`,
    'CREATE UNIQUE INDEX single_active_incident ON incidents(monitor_id) WHERE ended_at IS NULL',
    'CREATE INDEX incidents_recent ON incidents(started_at)',
    `CREATE TABLE incident_history (id TEXT PRIMARY KEY,incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
    at BIGINT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL)`,
  ]
}
const notifications = [
  `CREATE TABLE notification_channels (id TEXT PRIMARY KEY,name TEXT NOT NULL,provider TEXT NOT NULL,
    config TEXT NOT NULL, enabled INTEGER NOT NULL, created_at BIGINT NOT NULL)`,
  `CREATE TABLE notification_templates (id TEXT PRIMARY KEY, name TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, format TEXT NOT NULL)`,
  `CREATE TABLE notification_policies (id TEXT PRIMARY KEY, name TEXT NOT NULL, definition TEXT NOT NULL)`,
  `CREATE TABLE alert_rules (id TEXT PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER NOT NULL,
    policy_id TEXT NOT NULL REFERENCES notification_policies(id), definition TEXT NOT NULL)`,
  `CREATE TABLE alert_state (incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
    rule_id TEXT NOT NULL, stage TEXT NOT NULL, fired_at BIGINT NOT NULL, sequence INTEGER NOT NULL,
    PRIMARY KEY(incident_id,rule_id,stage))`,
  `CREATE TABLE deliveries (id TEXT PRIMARY KEY, dedup_key TEXT UNIQUE NOT NULL, group_key TEXT, channel_id TEXT NOT NULL,
    channel_name TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, payload TEXT NOT NULL, fallback_id TEXT,
    attempts INTEGER NOT NULL, max_attempts INTEGER NOT NULL, created_at BIGINT NOT NULL, due_at BIGINT NOT NULL,
    lease_until BIGINT, lease_id TEXT, sent_at BIGINT, error TEXT, parent_id TEXT)`,
  'CREATE INDEX delivery_queue ON deliveries(status,due_at,lease_until)',
  'CREATE INDEX delivery_history ON deliveries(created_at)',
  'CREATE INDEX delivery_groups ON deliveries(group_key,status)',
  `CREATE TABLE delivery_sources (delivery_id TEXT NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
   incident_id TEXT NOT NULL, monitor_id TEXT NOT NULL, rule_id TEXT NOT NULL, PRIMARY KEY(delivery_id,incident_id))`,
  'CREATE INDEX delivery_by_incident ON delivery_sources(incident_id,rule_id)',
  'CREATE INDEX delivery_by_monitor ON delivery_sources(monitor_id)',
  `CREATE TABLE status_pages (id TEXT PRIMARY KEY, slug TEXT UNIQUE NOT NULL, title TEXT NOT NULL, published INTEGER NOT NULL,
    definition TEXT NOT NULL, updated_at BIGINT NOT NULL)`,
]
export async function migrate(db: Database) {
  const sequence =
    db.dialect === 'sqlite' ? 'INTEGER PRIMARY KEY AUTOINCREMENT' : 'BIGSERIAL PRIMARY KEY'
  const migrations = [
    identity,
    monitoring,
    incidents(sequence),
    notifications,
    [
      'CREATE TABLE alert_work(incident_id TEXT PRIMARY KEY REFERENCES incidents(id) ON DELETE CASCADE, due_at BIGINT NOT NULL)',
      'CREATE INDEX alert_work_due ON alert_work(due_at)',
      'CREATE INDEX state_history ON alert_state(rule_id,stage,fired_at)',
      'CREATE INDEX incidents_by_monitor ON incidents(monitor_id,started_at)',
      'CREATE INDEX history_by_incident ON incident_history(incident_id,at)',
      'INSERT INTO alert_work(incident_id,due_at) SELECT id,updated_at FROM incidents WHERE ended_at IS NULL',
    ],
    [
      'ALTER TABLE incidents ADD COLUMN resolution TEXT',
      "UPDATE incidents SET resolution=CASE WHEN EXISTS(SELECT 1 FROM incident_history h WHERE h.incident_id=incidents.id AND h.kind='recovered') THEN 'recovered' ELSE 'manual' END WHERE ended_at IS NOT NULL",
      'ALTER TABLE alert_state ADD COLUMN sent_at BIGINT',
      'ALTER TABLE alert_state ADD COLUMN policy_id TEXT',
      'ALTER TABLE alert_state ADD COLUMN recipient_key TEXT',
      'ALTER TABLE alert_state ADD COLUMN batch_id TEXT',
      'ALTER TABLE delivery_sources ADD COLUMN stage TEXT',
      'ALTER TABLE delivery_sources ADD COLUMN policy_id TEXT',
      'ALTER TABLE delivery_sources ADD COLUMN batch_id TEXT',
      'ALTER TABLE deliveries ADD COLUMN not_before BIGINT',
      'UPDATE deliveries SET not_before=due_at',
      'CREATE INDEX delivery_batch ON delivery_sources(batch_id)',
      `UPDATE alert_state SET sent_at=(SELECT MIN(d.sent_at) FROM deliveries d JOIN delivery_sources s ON d.id=s.delivery_id
   WHERE s.incident_id=alert_state.incident_id AND s.rule_id=alert_state.rule_id AND d.status='sent' AND d.kind=alert_state.stage)`,
    ],
    [
      'ALTER TABLE incident_history ADD COLUMN author TEXT',
      'CREATE INDEX incidents_by_status_date ON incidents(status,started_at,id)',
      'CREATE INDEX deliveries_by_status_date ON deliveries(status,created_at,id)',
      'CREATE INDEX results_by_failure ON monitor_results(monitor_id,at,id) WHERE ok=0',
    ],
    [
      'CREATE TABLE monitor_templates (id TEXT PRIMARY KEY, name TEXT UNIQUE NOT NULL, definition TEXT NOT NULL)',
      `CREATE TABLE monitor_probes (
        id TEXT PRIMARY KEY, monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
        region TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL, samples TEXT NOT NULL DEFAULT '[]',
        disabled INTEGER NOT NULL DEFAULT 0, created_at BIGINT NOT NULL, next_at BIGINT NOT NULL,
        lease_id TEXT, lease_until BIGINT, revision INTEGER,
        UNIQUE(monitor_id,region))`,
    ],
    [
      'ALTER TABLE monitors ADD COLUMN first_failure_at BIGINT',
      "ALTER TABLE monitors ADD COLUMN flips TEXT NOT NULL DEFAULT '[]'",
      'ALTER TABLE monitors ADD COLUMN flapping_since BIGINT',
      'ALTER TABLE incidents ADD COLUMN first_failure_at BIGINT',
      'ALTER TABLE incidents ADD COLUMN notified_at BIGINT',
      'ALTER TABLE incidents ADD COLUMN muted_until BIGINT',
      `UPDATE incidents SET notified_at=(SELECT MIN(d.sent_at) FROM deliveries d JOIN delivery_sources s ON d.id=s.delivery_id WHERE s.incident_id=incidents.id AND d.status='sent' AND d.kind NOT IN ('manual','resolved','recovery'))`,
      'CREATE TABLE sample_diagnostics (sample_id TEXT PRIMARY KEY REFERENCES monitor_results(id) ON DELETE CASCADE, trace TEXT NOT NULL)',
      `CREATE TABLE agents (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, token_hash TEXT UNIQUE NOT NULL, created_at BIGINT NOT NULL, reported_at BIGINT, interval_sec INTEGER NOT NULL, auto_sync INTEGER NOT NULL, created_by TEXT NOT NULL, events TEXT NOT NULL DEFAULT '[]', snapshot TEXT)`,
      'CREATE TABLE agent_monitors (monitor_id TEXT PRIMARY KEY REFERENCES monitors(id) ON DELETE CASCADE,agent_id TEXT NOT NULL,resource TEXT NOT NULL)',
      'CREATE INDEX agents_by_monitor ON agent_monitors(agent_id,resource)',
      `CREATE TABLE telegram_messages (channel_id TEXT NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE, incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE, rule_id TEXT NOT NULL, target TEXT NOT NULL, message_id BIGINT NOT NULL, updated_at BIGINT NOT NULL, PRIMARY KEY(channel_id,incident_id,rule_id,message_id))`,
      'CREATE TABLE telegram_updates (channel_id TEXT NOT NULL REFERENCES notification_channels(id) ON DELETE CASCADE, update_id BIGINT NOT NULL, at BIGINT NOT NULL, PRIMARY KEY(channel_id,update_id))',
      'CREATE TABLE monitor_manifests (name TEXT PRIMARY KEY, monitor_id TEXT UNIQUE NOT NULL REFERENCES monitors(id) ON DELETE CASCADE, revision TEXT, applied_at BIGINT NOT NULL)',
    ],
  ]
  await db.tx(async (q) => {
    if (db.dialect === 'postgres') await q.one('SELECT pg_advisory_xact_lock(68072001)')
    await q.run(
      'CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at BIGINT NOT NULL)',
    )
    const current = await q.one<{ version: number | null }>(
      'SELECT MAX(version) AS version FROM schema_migrations',
    )
    const from = current?.version ?? 0
    if (from > migrations.length) throw new Error('database_newer_than_server')
    for (let version = from + 1; version <= migrations.length; version++) {
      for (const stmt of migrations[version - 1]) await q.run(stmt)
      await q.run('INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)', [version, Date.now()])
    }
  })
}
