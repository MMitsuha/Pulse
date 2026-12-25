import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import { agentRoutes } from './agents'
import { changeRoutes } from './changes'
import { changeMaintenance, syncMaintenance } from './maintenance'
import { certificateRoutes } from './certificates'
import { monitorTemplateRoutes } from './templates'
import { probeRoutes } from './probes'
import { lockDependencies, validateDependencies } from './dependencies'
import {
  monitorSchema,
  monitorBatchSchema,
  maintenanceSeries,
  type Maintenance,
  type MonitorSaved,
} from '@pulse/types'
import {
  mergeSecrets,
  guardDestination,
  isSensitive,
  Problem,
  requireValue,
  type Principal,
  type Query,
} from '@pulse/sdk'
import { digest, secret } from '@pulse/server'
import {
  getWindows,
  readMonitors,
  readSamples,
  replaceWindows,
  settings,
  unlock,
  type MonitorRow,
} from './records'
import { maintenanceAt, nextDue } from './state'
import { controlState } from './jobs'

// Only an explicit snapshot opts into conflict detection. An omitted snapshot
// must not inherit the empty array default used for the submitted calendar.
const saveSchema = monitorSchema.extend({
  expectedWindows: monitorSchema.shape.windows.unwrap().optional(),
})
function windowKey(windows: Maintenance[], after = 0) {
  return JSON.stringify(
    windows
      .filter((w) => w.endsAt > after)
      .map(({ startsAt, endsAt, title }) => [startsAt, endsAt, title])
      .sort(),
  )
}

export function monitorRoutes(ctx: Context) {
  certificateRoutes(ctx)
  monitorTemplateRoutes(ctx)
  probeRoutes(ctx)
  const { api, db, bus, providers, vault, journal, auth } = ctx
  const rowLock = db.dialect === 'postgres' ? ' FOR UPDATE' : ''
  const getRow = async (q: Query, id: string) =>
    requireValue(await q.one<MonitorRow>('SELECT * FROM monitors WHERE id=?' + rowLock, [id]))
  const changed = (id: string) => {
    bus.emit('cancel', id)
    bus.emit('changed', 'monitors', id)
    bus.emit('results')
  }
  async function save(
    user: Principal,
    body: unknown,
    existingId?: string,
    within?: Query,
  ): Promise<MonitorSaved & { resetJob?: boolean }> {
    const {
      name,
      provider,
      config,
      windows: submitted,
      expectedWindows,
      clearSecrets,
      authorized,
      ...definition
    } = saveSchema.parse(body)
    // The console grants this target through a role-checked, same-origin save.
    // Automation still needs an explicit declaration in addition to its token scope.
    if (!user.sessionId && !authorized) throw new Problem(400, 'target_authorization_required')
    const plugin = requireValue(providers.monitors.get(provider), 'provider_unavailable')
    const id = existingId ?? randomUUID()
    const pushKey = plugin.push && !existingId ? secret() : undefined
    const persist = async (q: Query) => {
      await validateDependencies(q, id, definition.dependsOn ?? [], db.dialect)
      const now = Date.now()
      const prev = existingId ? await getRow(q, existingId) : undefined
      if (prev && prev.provider !== provider) throw new Problem(409, 'provider_immutable')
      const previous = prev ? settings(prev) : undefined
      if (!definition.dependsOn && previous?.dependsOn) definition.dependsOn = previous.dependsOn
      if (definition.flap === undefined && previous?.flap) definition.flap = previous.flap
      const accessChanged =
        definition.allowPrivate !== (previous?.allowPrivate ?? false) ||
        definition.allowReserved !== (previous?.allowReserved ?? false)
      const priorAccess = previous?.allowPrivate || previous?.allowReserved
      if (accessChanged && !auth.allowed(user, 'admin')) throw new Problem(403, 'private_access_admin')
      if (
        (definition.allowPrivate || definition.allowReserved) &&
        (plugin.push || !plugin.fields.some((field) => field.target))
      )
        throw new Problem(
          400,
          'invalid_field',
          definition.allowReserved ? 'allowReserved' : 'allowPrivate',
        )
      if (
        definition.policyId &&
        !(await q.one('SELECT id FROM notification_policies WHERE id=?', [definition.policyId]))
      )
        throw new Problem(400, 'invalid_policy')
      const existing = prev ? unlock(prev, vault) : null
      const prior = { ...existing }
      for (const key of clearSecrets)
        if (plugin.fields.some((f) => f.key === key && isSensitive(f) && !f.destination))
          delete prior[key]
      let normalized
      try {
        normalized = plugin.validate(mergeSecrets(plugin.fields, config, prior))
      } catch (error) {
        if (error instanceof Problem) throw error
        throw new Problem(400, 'invalid_monitor_config')
      }
      guardDestination(plugin.fields, prior, config, normalized)
      const encrypted = vault.seal(normalized, 'monitor:' + id)
      const currentWindows = prev ? ((await getWindows(q, id)).get(id) ?? []) : []
      const currentKey = windowKey(currentWindows)
      let windows = submitted
      if (prev && expectedWindows && currentKey !== windowKey(expectedWindows)) {
        // Saving unrelated fields must not overwrite a calendar changed by another operator.
        if (windowKey(submitted) === windowKey(expectedWindows)) windows = currentWindows
        else if (windowKey(submitted) !== currentKey) throw new Problem(409, 'maintenance_conflict')
      }
      const maintenance = maintenanceAt(windows, now)
      const changedProbe = accessChanged || JSON.stringify(existing) !== JSON.stringify(normalized)
      if (priorAccess && changedProbe && !auth.allowed(user, 'admin'))
        throw new Problem(403, 'private_access_admin')
      let reschedule = false
      if (prev && currentKey !== windowKey(windows)) {
        // Account for elapsed windows before removing them. Cleaning up already
        // processed history should leave active leases and alert timers alone.
        const crossed = await syncMaintenance(q, journal, prev, currentWindows, now)
        reschedule = crossed || windowKey(currentWindows, now) !== windowKey(windows, now)
        await replaceWindows(q, id, windows)
        if (reschedule) await ctx.references.recheckWindows(q, [id], now)
      }
      const control = controlState(!!prev?.paused, maintenance)
      const reset = !prev || changedProbe || prev.status === 'MAINTENANCE' || !!maintenance
      const status = reset ? control : prev.status
      const due =
        maintenance ??
        nextDue(windows, now, plugin.push && !prev ? now + definition.intervalSec * 1000 + 1 : now)
      if (prev && previous) {
        const old = previous
        const flapChanged = JSON.stringify(old.flap ?? null) !== JSON.stringify(definition.flap ?? null)
        if (reset)
          await q.run(
            "UPDATE monitors SET first_failure_at=NULL,flips='[]',flapping_since=NULL WHERE id=?",
            [id],
          )
        else if (flapChanged)
          await q.run("UPDATE monitors SET flips='[]',flapping_since=NULL WHERE id=?", [id])
        if ((reset || flapChanged) && prev.flapping_since != null)
          await q.run(
            'UPDATE alert_work SET due_at=? WHERE incident_id IN (SELECT id FROM incidents WHERE monitor_id=?) AND due_at>?',
            [now, id, now],
          )
        const scheduleChanged =
          reschedule ||
          old.intervalSec !== definition.intervalSec ||
          old.timeoutMs !== definition.timeoutMs ||
          old.retries !== definition.retries ||
          old.responseThresholdMs !== definition.responseThresholdMs ||
          old.failureThreshold !== definition.failureThreshold
        if (
          old.policyId !== definition.policyId ||
          JSON.stringify(old.dependsOn ?? []) !== JSON.stringify(definition.dependsOn ?? []) ||
          old.severity !== definition.severity ||
          JSON.stringify(old.tags) !== JSON.stringify(definition.tags)
        ) {
          await journal.append(q, {
            monitorId: id,
            at: now,
            previous: prev.status,
            status: prev.status,
            failures: prev.failures,
            severity: definition.severity,
            message: 'Routing updated',
            configuration: true,
          })
        }
        if (!changedProbe && !scheduleChanged && status === prev.status) {
          // A display or routing edit must not interrupt a check or start a new failure streak.
          await q.run('UPDATE monitors SET name=?,definition=? WHERE id=?', [
            name,
            JSON.stringify(definition),
            id,
          ])
          return false
        }
        await q.run(
          `UPDATE monitors SET name=?,definition=?,config=?,revision=revision+1,
            lease_id=NULL,lease_until=NULL,failures=?,status=?,due_at=?,changed_at=?,message=?,latency_ms=?,checked_at=?
            WHERE id=?`,
          [
            name,
            JSON.stringify(definition),
            encrypted,
            reset ? 0 : prev.failures,
            status,
            reset || reschedule ? due : Math.min(due, prev.due_at),
            status === prev.status && !changedProbe ? prev.changed_at : now,
            reset ? null : prev.message,
            reset ? null : prev.latency_ms,
            reset ? null : prev.checked_at,
            id,
          ],
        )
        if (changedProbe) {
          await q.run(
            'UPDATE monitor_probes SET disabled=1,lease_id=NULL,lease_until=NULL WHERE monitor_id=?',
            [id],
          )
          await q.run('UPDATE monitors SET authorized_by=?,authorized_at=? WHERE id=?', [
            user.id,
            now,
            id,
          ])
        }
      } else {
        await q.run(
          `INSERT INTO monitors(id,name,provider,definition,config,authorized_by,authorized_at,created_at,status,changed_at,due_at,heartbeat_hash)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
          [
            id,
            name,
            provider,
            JSON.stringify(definition),
            encrypted,
            user.id,
            now,
            now,
            status,
            now,
            due,
            pushKey ? digest(pushKey) : null,
          ],
        )
        await replaceWindows(q, id, windows)
      }
      if (provider === 'agent' && changedProbe) {
        const agent = await q.one('SELECT id FROM agents WHERE id=?', [String(normalized.agentId)])
        if (!agent) throw new Problem(400, 'agent_missing')
        await q.run(
          'INSERT INTO agent_monitors(monitor_id,agent_id,resource) VALUES(?,?,?) ON CONFLICT(monitor_id) DO UPDATE SET agent_id=excluded.agent_id,resource=excluded.resource',
          [id, String(normalized.agentId), String(normalized.resource)],
        )
      }
      if (!prev || status !== prev.status)
        await journal.append(q, {
          monitorId: id,
          at: now,
          previous: prev?.status ?? 'PENDING',
          status,
          failures: 0,
          severity: definition.severity,
          message: prev ? 'Monitor updated' : 'Monitor created',
        })
      return true
    }
    if (within) return { id, pushKey, resetJob: await persist(within) }
    const resetJob = await db.tx(persist)
    if (resetJob) bus.emit('cancel', id)
    bus.emit('changed', 'monitors', id)
    bus.emit('results')
    bus.emit('incidents')
    return { id, pushKey }
  }
  agentRoutes(ctx, save)
  changeRoutes(ctx, save)
  api.route(ctx, 'GET', '/monitors', 'read', ({ user }) =>
    readMonitors(db, ctx.metrics, providers, vault, auth.allowed(user, 'monitors:write')),
  )
  api.route(ctx, 'GET', '/monitors/:id', 'read', async ({ user, params }) =>
    requireValue(
      (
        await readMonitors(
          db,
          ctx.metrics,
          providers,
          vault,
          auth.allowed(user, 'monitors:write'),
          params.id,
        )
      )[0],
    ),
  )
  api.route(ctx, 'GET', '/monitors/:id/results', 'read', ({ params, query, user }) =>
    readSamples(db, params.id, query, auth.allowed(user, 'monitors:write')),
  )
  api.route(ctx, 'POST', '/monitors', 'monitors:write', ({ user, body }) => save(user!, body))
  api.route(ctx, 'PUT', '/monitors/:id', 'monitors:write', ({ user, body, params }) =>
    save(user!, body, params.id),
  )
  api.route(ctx, 'POST', '/monitors/bulk', 'monitors:write', async ({ body }) => {
    const command = monitorBatchSchema.parse(body)
    const ids = [...new Set(command.ids)].sort()
    if (
      command.action === 'check' &&
      !ctx.manager.list().some((p) => p.id === 'scheduler' && p.state === 'ACTIVE')
    )
      throw new Problem(409, 'scheduler_unavailable')
    const modified: string[] = []
    const preserveLease = new Set<string>()
    await db.tx(async (q) => {
      const now = Date.now()
      const entry = command.action === 'maintenance' ? command.window : null
      let calendar: Maintenance[] | null = null
      if (command.action === 'maintenance' && entry) {
        if ('durationSec' in entry) {
          if (command.repeat) throw new Problem(400, 'invalid_window')
          calendar = [{ title: entry.title, startsAt: now, endsAt: now + entry.durationSec * 1000 }]
        } else {
          calendar = maintenanceSeries(entry, command.repeat)
          if (!calendar.length) throw new Problem(400, 'invalid_window')
        }
      }
      if (command.action === 'delete') {
        await lockDependencies(q, db.dialect)
        await ctx.references.detachMonitors(q, ids)
      }
      for (const id of ids) {
        const row = await getRow(q, id)
        if (command.action === 'delete') {
          modified.push(id)
          await q.run('DELETE FROM monitors WHERE id=?', [id])
          continue
        }
        const windows = (await getWindows(q, id)).get(id) ?? []
        if (command.action === 'maintenance' || command.action === 'end-maintenance') {
          const change = await changeMaintenance(q, journal, row, windows, now, calendar)
          if (change === 'preserve') preserveLease.add(id)
          if (change) modified.push(id)
          continue
        }
        const maintenance = maintenanceAt(windows, now)
        if (command.action === 'check') {
          if (!providers.monitors.has(row.provider)) throw new Problem(409, 'provider_unavailable')
          if (row.paused || maintenance) throw new Problem(409, 'monitor_suspended')
          modified.push(id)
          await q.run('UPDATE monitors SET due_at=? WHERE id=?', [Math.min(now, row.due_at), id])
          continue
        }
        const pause = command.action === 'pause'
        if (!!row.paused === pause) continue
        modified.push(id)
        const status = controlState(pause, maintenance)
        await q.run(
          `UPDATE monitors SET paused=?,status=?,first_failure_at=NULL,flips='[]',flapping_since=NULL,failures=0,changed_at=?,due_at=?,revision=revision+1,
       lease_id=NULL,lease_until=NULL,message=NULL WHERE id=?`,
          [+pause, status, now, maintenance ?? now, id],
        )
        await journal.append(q, {
          monitorId: id,
          previous: row.status,
          status,
          at: now,
          failures: 0,
          severity: settings(row).severity,
          message: pause ? 'Paused' : 'Resumed',
        })
      }
      if (command.action === 'end-maintenance' && modified.length)
        await ctx.references.recheckWindows(q, modified, now)
    })
    if (command.action === 'check') bus.emit('results')
    else
      for (const id of modified) {
        if (preserveLease.has(id)) bus.emit('changed', 'monitors', id)
        else changed(id)
      }
    if (command.action === 'delete') bus.emit('changed', 'status')
    return { affected: modified.length }
  })
  api.route(ctx, 'POST', '/monitors/:id/push-key', 'monitors:write', async ({ params }) => {
    const key = secret()
    if (
      !(await db.run('UPDATE monitors SET heartbeat_hash=? WHERE id=? AND heartbeat_hash IS NOT NULL', [
        digest(key),
        params.id,
      ]))
    )
      throw new Problem(404, 'not_found')
    return { pushKey: key }
  })
  api.route(ctx, 'POST', '/push/:key', 'public', async ({ params }) => {
    const hash = digest(params.key),
      at = Date.now()
    const id = await db.tx(async (q) => {
      const row = requireValue(
        await q.one<MonitorRow>('SELECT * FROM monitors WHERE heartbeat_hash=?' + rowLock, [hash]),
      )
      await q.run(
        `UPDATE monitors SET heartbeat_at=?,due_at=?,revision=revision+1,lease_id=NULL,lease_until=NULL WHERE id=?`,
        [at, Math.min(at, row.due_at), row.id],
      )
      return row.id
    })
    changed(id)
    return { accepted: true, at }
  })
}
