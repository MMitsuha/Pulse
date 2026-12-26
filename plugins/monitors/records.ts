import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { historyQuery } from '@pulse/server'
import type { Config, Monitor, MonitorSettings, Maintenance, Status, Sample } from '@pulse/types'
import {
  isSensitive,
  publicConfig,
  requireValue,
  type Metrics,
  type Database,
  type Query,
  type Vault,
  type ProviderRegistry,
} from '@pulse/sdk'

export interface MonitorRow {
  id: string
  name: string
  provider: string
  definition: string
  config: string
  status: Status
  paused: number
  failures: number
  latency_ms: number | null
  message: string | null
  checked_at: number | null
  changed_at: number
  created_at: number
  revision: number
  first_failure_at: number | null
  flips: string
  flapping_since: number | null
  heartbeat_hash: string | null
  heartbeat_at: number | null
  lease_id: string | null
  lease_until: number | null
  due_at: number
}
interface WindowRow {
  monitor_id: string
  starts_at: number
  ends_at: number
  title: string
}
export async function getMonitor(q: Query, id: string, lock: '' | ' FOR UPDATE' = '') {
  return requireValue(await q.one<MonitorRow>('SELECT * FROM monitors WHERE id=?' + lock, [id]))
}
export function settings(row: MonitorRow): MonitorSettings {
  const definition = JSON.parse(row.definition) as MonitorSettings
  return {
    ...definition,
    allowPrivate: definition.allowPrivate === true,
    allowReserved: definition.allowReserved === true,
  }
}
export function unlock(row: MonitorRow, vault: Vault) {
  try {
    return vault.open<Config>(row.config, 'monitor:' + row.id)
  } catch {
    return null
  }
}
export async function replaceWindows(q: Query, id: string, windows: Maintenance[]) {
  await q.run('DELETE FROM maintenance_windows WHERE monitor_id=?', [id])
  for (const w of windows)
    await q.run(
      'INSERT INTO maintenance_windows(id,monitor_id,starts_at,ends_at,title) VALUES(?,?,?,?,?)',
      [randomUUID(), id, w.startsAt, w.endsAt, w.title],
    )
}
export async function getWindows(q: Query, id?: string) {
  const rows = await q.all<WindowRow>(
    'SELECT * FROM maintenance_windows ' + (id ? 'WHERE monitor_id=? ' : '') + 'ORDER BY starts_at',
    id ? [id] : [],
  )
  const groups = new Map<string, Maintenance[]>()
  for (const w of rows) {
    const list = groups.get(w.monitor_id) ?? []
    list.push({ title: w.title, startsAt: w.starts_at, endsAt: w.ends_at })
    groups.set(w.monitor_id, list)
  }
  return groups
}
export async function getMonitorWindows(q: Query, id: string) {
  return (await getWindows(q, id)).get(id) ?? []
}
export async function readMonitors(
  db: Database,
  metrics: Metrics,
  providers: ProviderRegistry,
  vault: Vault,
  canConfigure: boolean,
  id?: string,
): Promise<Monitor[]> {
  const snapshot = await db.tx(async (q) => {
    const rows = await q.all<MonitorRow>(
      'SELECT * FROM monitors ' + (id ? 'WHERE id=? ' : '') + 'ORDER BY created_at,name',
      id ? [id] : [],
    )
    if (!rows.length) return
    const windows = await getWindows(q, id)
    // Seek into the (monitor_id, at) index per service, using the same tie-break as readSamples.
    const projection =
      db.dialect === 'postgres'
        ? 'JOIN LATERAL (SELECT id,at,ok,status FROM monitor_results WHERE monitor_id=m.id ORDER BY at DESC,id DESC LIMIT 36) r ON TRUE'
        : 'JOIN monitor_results r ON r.rowid IN (SELECT rowid FROM monitor_results WHERE monitor_id=m.id ORDER BY at DESC,id DESC LIMIT 36)'
    const results = await q.all<{ monitor_id: string; at: number; ok: number; status: Status }>(
      `SELECT m.id AS monitor_id,r.at,r.ok,r.status FROM monitors m ${projection} ${id ? 'WHERE m.id=?' : ''} ORDER BY r.at,r.id`,
      id ? [id] : [],
    )
    return { rows, windows, results, ratios: await metrics.ratios(q, id) }
  }, 'snapshot')
  if (!snapshot) return []
  const { rows, windows, results, ratios } = snapshot
  const recent = new Map<string, Monitor['recent']>()
  for (const r of results) {
    const list = recent.get(r.monitor_id) ?? []
    list.push({ at: r.at, ok: !!r.ok, status: r.status })
    recent.set(r.monitor_id, list)
  }
  return rows.map((row) => {
    const fields = providers.monitors.get(row.provider)?.fields ?? []
    const config = canConfigure ? (unlock(row, vault) ?? {}) : {}
    return {
      id: row.id,
      name: row.name,
      provider: row.provider,
      ...settings(row),
      status: row.status,
      failures: row.failures,
      flapping: row.flapping_since != null,
      flappingSince: row.flapping_since,
      transitions: JSON.parse(row.flips).length,
      config: publicConfig(fields, config),
      configuredSecrets: fields
        .filter(
          (f) =>
            isSensitive(f) &&
            config[f.key] != null &&
            (f.type !== 'json' || JSON.stringify(config[f.key]) !== '{}'),
        )
        .map((f) => f.key),
      latencyMs: row.latency_ms,
      message: row.message,
      checkedAt: row.checked_at,
      changedAt: row.changed_at,
      createdAt: row.created_at,
      heartbeatAt: row.heartbeat_at,
      windows: windows.get(row.id) ?? [],
      uptime: ratios.get(row.id) ?? null,
      recent: recent.get(row.id) ?? [],
    }
  })
}
interface ResultRow {
  trace?: string | null
  id: string
  status: Status
  at: number
  ok: number
  latency_ms: number
  message: string
  code: number | null
  certificate_days: number | null
  attempts: number
}
export async function readSamples(
  q: Query,
  id: string,
  query: URLSearchParams,
  showAddress = false,
): Promise<Sample[]> {
  const { conditions, params, limit } = historyQuery(query, 'results')
  const outcome = z
    .enum(['passed', 'failed', 'degraded', 'retried'])
    .optional()
    .parse(query.get('outcome') ?? undefined)
  const filters = {
    passed: "ok=1 AND status<>'DEGRADED'",
    failed: 'ok=0',
    degraded: "ok=1 AND status='DEGRADED'",
    retried: 'attempts>1',
  }
  if (outcome) conditions.push(filters[outcome])
  const where = ['monitor_id=?', ...conditions].join(' AND ')
  const rows = await q.all<ResultRow>(
    'SELECT *, (SELECT trace FROM sample_diagnostics WHERE sample_id=monitor_results.id) AS trace FROM monitor_results WHERE ' +
      where +
      ' ORDER BY at DESC,id DESC LIMIT ?',
    [id, ...params, limit],
  )
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    ...(r.trace
      ? {
          trace: (JSON.parse(r.trace) as import('@pulse/types').HttpPhase[]).map((phase) => ({
            ...phase,
            address: showAddress ? phase.address : undefined,
          })),
        }
      : {}),
    at: r.at,
    ok: !!r.ok,
    latencyMs: r.latency_ms,
    message: r.message,
    code: r.code,
    certificateDays: r.certificate_days,
    attempts: r.attempts,
  }))
}
