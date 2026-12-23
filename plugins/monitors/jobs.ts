import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { MonitorService, Query, ScheduledMonitor } from '@pulse/sdk'
import type { Maintenance, Status } from '@pulse/types'
import { getWindows, settings, unlock, type MonitorRow } from './records'
import { maintenanceAt, nextDue, nextState } from './state'

export function createMonitorService(ctx: Context): MonitorService {
  const { db, vault, bus, journal, metrics, providers } = ctx
  const publish = (id: string) => {
    bus.emit('changed', 'monitors', id)
    bus.emit('results')
  }
  async function suspend(q: Query, row: MonitorRow, until: number, now: number) {
    const changed = await q.run(
      `UPDATE monitors SET status='MAINTENANCE',failures=0,changed_at=?,due_at=?,
    lease_until=NULL,lease_id=NULL WHERE id=? AND revision=? AND paused=0`,
      [row.status === 'MAINTENANCE' ? row.changed_at : now, until, row.id, row.revision],
    )
    if (!changed) return
    if (row.status !== 'MAINTENANCE')
      await journal.append(q, {
        monitorId: row.id,
        at: now,
        status: 'MAINTENANCE',
        previous: row.status,
        message: 'Maintenance window',
        failures: 0,
        severity: settings(row).severity,
      })
  }
  async function pending(
    q: Query,
    row: MonitorRow,
    at: number,
    due: number,
    message: string | null,
    failures = 0,
  ) {
    const changedAt = row.status === 'PENDING' ? row.changed_at : at
    await q.run(
      `UPDATE monitors SET status='PENDING',changed_at=?,due_at=?,message=?,failures=?,
        lease_until=NULL,lease_id=NULL WHERE id=?`,
      [changedAt, due, message, failures, row.id],
    )
    if (row.status !== 'PENDING')
      await journal.append(q, {
        monitorId: row.id,
        previous: row.status,
        status: 'PENDING',
        at,
        failures,
        message: message ?? 'Maintenance ended',
        severity: settings(row).severity,
      })
    row.status = 'PENDING'
    row.changed_at = changedAt
    row.due_at = due
    row.failures = failures
    row.message = message
  }
  async function syncMaintenance(q: Query, row: MonitorRow, windows: Maintenance[], now: number) {
    // A restart, a late check or an expired lease can skip a whole window.
    // Advance due_at past each merged interval so it cannot be replayed.
    let changed = false
    if (row.status === 'MAINTENANCE' && !maintenanceAt(windows, row.due_at)) {
      await pending(q, row, row.due_at, row.due_at, null)
      changed = true
    }
    for (const w of windows) {
      if (w.startsAt > now) break
      if (w.endsAt <= row.due_at) continue
      const until = maintenanceAt(windows, w.startsAt) ?? w.endsAt
      await suspend(q, row, until, w.startsAt)
      changed = true
      row.status = 'MAINTENANCE'
      if (until > now) break
      await pending(q, row, until, until, null)
    }
    return changed
  }
  return {
    async claim(limit, now) {
      if (limit <= 0) return []
      const changed = new Set<string>()
      const jobs = await db.tx(async (q) => {
        const rows = await q.all<MonitorRow>(
          `SELECT * FROM monitors WHERE paused=0 AND due_at<=?
      AND (lease_until IS NULL OR lease_until<=?) ORDER BY due_at,id LIMIT ?${db.dialect === 'postgres' ? ' FOR UPDATE SKIP LOCKED' : ''}`,
          [now, now, limit],
        )
        const claimed: ScheduledMonitor[] = []
        for (const row of rows) {
          const def = settings(row)
          const windows = (await getWindows(q, row.id)).get(row.id) ?? []
          if (await syncMaintenance(q, row, windows, now)) changed.add(row.id)
          if (row.status === 'MAINTENANCE') continue
          const config = unlock(row, vault)
          if (!config || !providers.monitors.has(row.provider)) {
            const reason = config ? 'Provider unavailable' : 'Configuration unavailable'
            const due = nextDue(windows, now, now + (config ? 5000 : 60000))
            if (row.status !== 'PENDING' || row.message !== reason) changed.add(row.id)
            await pending(q, row, now, due, reason, row.failures)
            continue
          }
          const leaseId = randomUUID()
          const expires = now + 15000 + (def.retries + 1) * (def.timeoutMs + 2500)
          const ok = await q.run(
            `UPDATE monitors SET lease_id=?,lease_until=? WHERE id=? AND revision=? AND paused=0
      AND (lease_until IS NULL OR lease_until<=?)`,
            [leaseId, expires, row.id, row.revision, now],
          )
          if (ok)
            claimed.push({
              ...def,
              id: row.id,
              provider: row.provider,
              config,
              leaseId,
              revision: row.revision,
              claimedAt: now,
              createdAt: row.created_at,
              lastHeartbeatAt: row.heartbeat_at,
              status: row.status,
              windows,
            })
        }
        return claimed
      })
      for (const id of changed) publish(id)
      return jobs
    },
    async finish(job, result, attempts, at) {
      const latency = Math.max(0, Math.round(result.latencyMs ?? 0))
      const committed = await db.tx(async (q) => {
        const row = await q.one<MonitorRow>(
          'SELECT * FROM monitors WHERE id=? AND lease_id=? AND revision=? AND paused=0' +
            (db.dialect === 'postgres' ? ' FOR UPDATE' : ''),
          [job.id, job.leaseId, job.revision],
        )
        if (!row) return false
        // A window beyond this lease can be added without cancelling the check.
        const windows = (await getWindows(q, row.id)).get(row.id) ?? []
        if (await syncMaintenance(q, row, windows, at)) return true
        const message = result.message.slice(0, 512)
        if (row.heartbeat_hash && row.heartbeat_at === null && result.ok) {
          // A longer interval can put an overdue monitor back in its initial wait.
          // Until the first push there is no successful observation to record.
          const due = nextDue(windows, at, Math.max(at + 1, result.nextCheckAt ?? at + 1000))
          await pending(q, row, at, due, message)
          return true
        }
        const { status, failures } = nextState(
          row.status,
          row.failures,
          result,
          job.failureThreshold,
          job.responseThresholdMs,
        )
        const due = nextDue(
          windows,
          at,
          Math.max(at + 1, result.nextCheckAt ?? at + job.intervalSec * 1000),
        )
        const updated = await q.run(
          `UPDATE monitors SET status=?,failures=?,latency_ms=?,message=?,checked_at=?,changed_at=?,due_at=?,
      lease_id=NULL,lease_until=NULL WHERE id=? AND lease_id=? AND revision=?`,
          [
            status,
            failures,
            latency,
            message,
            at,
            status === row.status ? row.changed_at : at,
            due,
            job.id,
            job.leaseId,
            job.revision,
          ],
        )
        if (!updated) return false
        await q.run(
          `INSERT INTO monitor_results(id,monitor_id,at,status,ok,latency_ms,message,code,certificate_days,attempts)
      VALUES(?,?,?,?,?,?,?,?,?,?)`,
          [
            randomUUID(),
            job.id,
            at,
            status,
            +result.ok,
            latency,
            message,
            result.code ?? null,
            result.certificateDays ?? null,
            attempts,
          ],
        )
        await metrics.record(q, job.id, at, { ...result, latencyMs: latency })
        // A dispatcher may have already observed PENDING on maintenance exit.
        // Recheck deferred work once the first definitive observation commits.
        if (row.status === 'PENDING' && status !== 'PENDING')
          await ctx.references.recheckWindows(q, [row.id], at)
        if (status !== row.status || !result.ok || status === 'DEGRADED' || row.failures > 0) {
          await journal.append(q, {
            monitorId: row.id,
            previous: row.status,
            status,
            at,
            failures,
            message,
            severity: settings(row).severity,
          })
        }
        return true
      })
      if (committed) publish(job.id)
      return committed
    },
    async release(job, due) {
      const now = Date.now()
      const changed = await db.tx(async (q) => {
        const row = await q.one<MonitorRow>(
          'SELECT * FROM monitors WHERE id=? AND lease_id=? AND revision=? AND paused=0' +
            (db.dialect === 'postgres' ? ' FOR UPDATE' : ''),
          [job.id, job.leaseId, job.revision],
        )
        if (!row) return false
        const windows = (await getWindows(q, row.id)).get(row.id) ?? []
        if (await syncMaintenance(q, row, windows, now)) return true
        await q.run(
          'UPDATE monitors SET lease_id=NULL,lease_until=NULL,due_at=? WHERE id=? AND lease_id=? AND revision=?',
          [nextDue(windows, now, due), job.id, job.leaseId, job.revision],
        )
        return false
      })
      if (changed) publish(job.id)
    },
  }
}
export const controlState = (paused: boolean, until: number | null): Status =>
  paused ? 'PAUSED' : until ? 'MAINTENANCE' : 'PENDING'
