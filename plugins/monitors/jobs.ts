import { observe } from './flapping'
import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { MonitorService, ScheduledMonitor } from '@pulse/sdk'
import type { Status } from '@pulse/types'
import { getWindows, settings, unlock, type MonitorRow } from './records'
import { nextDue, nextState } from './state'
import { pending, syncMaintenance } from './maintenance'

export function createMonitorService(ctx: Context): MonitorService {
  const { db, vault, bus, journal, metrics, providers } = ctx
  const publish = (id: string) => {
    bus.emit('changed', 'monitors', id)
    bus.emit('results')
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
          if (await syncMaintenance(q, journal, row, windows, now)) changed.add(row.id)
          if (row.status === 'MAINTENANCE') continue
          const config = unlock(row, vault)
          if (!config || !providers.monitors.has(row.provider)) {
            const reason = config ? 'Provider unavailable' : 'Configuration unavailable'
            const due = nextDue(windows, now, now + (config ? 5000 : 60000))
            if (row.status !== 'PENDING' || row.message !== reason) changed.add(row.id)
            await pending(q, journal, row, now, due, reason, row.failures)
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
      let flapChanged = false
      const committed = await db.tx(async (q) => {
        const row = await q.one<MonitorRow>(
          'SELECT * FROM monitors WHERE id=? AND lease_id=? AND revision=? AND paused=0' +
            (db.dialect === 'postgres' ? ' FOR UPDATE' : ''),
          [job.id, job.leaseId, job.revision],
        )
        if (!row) return false
        // A window beyond this lease can be added without cancelling the check.
        const windows = (await getWindows(q, row.id)).get(row.id) ?? []
        if (await syncMaintenance(q, journal, row, windows, at)) return true
        const message = result.message.slice(0, 512)
        if (row.heartbeat_hash && row.heartbeat_at === null && result.ok) {
          // A longer interval can put an overdue monitor back in its initial wait.
          // Until the first push there is no successful observation to record.
          const due = nextDue(windows, at, Math.max(at + 1, result.nextCheckAt ?? at + 1000))
          await pending(q, journal, row, at, due, message)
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
        const observed = observe(row, status, at, result.ok)
        const updated = await q.run(
          `UPDATE monitors SET first_failure_at=?,flips=?,flapping_since=?,status=?,failures=?,latency_ms=?,message=?,checked_at=?,changed_at=?,due_at=?,
      lease_id=NULL,lease_until=NULL WHERE id=? AND lease_id=? AND revision=?`,
          [
            observed.first,
            observed.flips,
            observed.since,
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
        const sampleId = randomUUID()
        await q.run(
          `INSERT INTO monitor_results(id,monitor_id,at,status,ok,latency_ms,message,code,certificate_days,attempts)
      VALUES(?,?,?,?,?,?,?,?,?,?)`,
          [
            sampleId,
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
        if (result.trace?.length)
          await q.run('INSERT INTO sample_diagnostics(sample_id,trace) VALUES(?,?)', [
            sampleId,
            JSON.stringify(result.trace),
          ])
        await metrics.record(q, job.id, at, { ...result, latencyMs: latency })
        // A dispatcher may have already observed PENDING on maintenance exit.
        // Recheck deferred work once the first definitive observation commits.
        if (row.status === 'PENDING' && status !== 'PENDING')
          await ctx.references.recheckWindows(q, [row.id], at)
        if (row.flapping_since !== observed.since) {
          flapChanged = true
          await q.run(
            'UPDATE alert_work SET due_at=? WHERE incident_id IN (SELECT id FROM incidents WHERE monitor_id=?) AND due_at>?',
            [at, row.id, at],
          )
        }
        if (status !== row.status || !result.ok || status === 'DEGRADED' || row.failures > 0) {
          await journal.append(q, {
            monitorId: row.id,
            previous: row.status,
            firstFailureAt: observed.first ?? at,
            status,
            at,
            failures,
            message,
            severity: settings(row).severity,
          })
        }
        return true
      })
      if (committed) {
        publish(job.id)
        if (flapChanged) bus.emit('incidents')
      }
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
        if (await syncMaintenance(q, journal, row, windows, now)) return true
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
