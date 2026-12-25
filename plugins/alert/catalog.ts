import { randomUUID } from 'node:crypto'
import { definePlugin, Problem, type Query, type Issue, type PolicyCatalog } from '@pulse/sdk'
import {
  policySchema,
  ruleSchema,
  type AlertRule,
  type NotificationPolicy,
  type MonitorSettings,
} from '@pulse/types'
import { audibleAt, matches, recipientKey, escalationKey } from './timing'
import { holdUntil } from './hold'
import { dependencyDeadline } from './dependencies'

interface RuleRow {
  id: string
  name: string
  policy_id: string
  enabled: number
  definition: string
}
interface PolicyRow {
  id: string
  name: string
  definition: string
}
export function policy(row: PolicyRow): NotificationPolicy {
  return { ...policySchema.parse({ ...JSON.parse(row.definition), name: row.name }), id: row.id }
}
export function rule(row: RuleRow): AlertRule {
  return {
    ...ruleSchema.parse({
      ...JSON.parse(row.definition),
      policyId: row.policy_id,
      name: row.name,
      enabled: !!row.enabled,
    }),
    id: row.id,
  }
}
const directPrefix = 'direct:'
export function candidates(issue: Issue, rules: AlertRule[]): AlertRule[] {
  if (!issue.monitor.policyId) return rules
  return [
    {
      id: directPrefix + issue.monitor.policyId,
      name: 'Monitor policy',
      policyId: issue.monitor.policyId,
      enabled: true,
      minFailures: 1,
      delaySec: 0,
      monitorIds: [],
      tags: [],
      severities: ['Info', 'Warning', 'Critical'],
      statuses: ['DOWN', 'DEGRADED'],
    },
  ]
}
async function reschedule(q: Query) {
  const now = Date.now()
  // Reconsider unsent recoveries and delayed entries, preserving their original grouping or retry deadline.
  await q.run('UPDATE alert_work SET due_at=? WHERE due_at>?', [now, now])
  await q.run(
    "UPDATE deliveries SET due_at=not_before WHERE status IN ('pending','retry') AND not_before IS NOT NULL AND due_at>not_before",
  )
  // A new rule or a shorter wait must also evaluate incidents that predate the edit.
  await q.run(
    `INSERT INTO alert_work(incident_id,due_at) SELECT id,? FROM incidents WHERE ended_at IS NULL
  ON CONFLICT(incident_id) DO UPDATE SET due_at=excluded.due_at`,
    [Date.now()],
  )
}
export const policiesPlugin = definePlugin({
  id: 'policies',
  name: 'Rules & notification policies',
  version: '1.0.0',
  kind: 'service',
  inject: ['db', 'bus', 'api', 'incidents'],
  fields: [],
  apply(ctx) {
    const { db, bus, api, incidents } = ctx
    const catalog: PolicyCatalog = {
      async load(q) {
        const policies = (
          await q.all<PolicyRow>('SELECT * FROM notification_policies ORDER BY name')
        ).map(policy)
        const rules = (await q.all<RuleRow>('SELECT * FROM alert_rules ORDER BY name')).map(rule)
        return { policies: new Map(policies.map((p) => [p.id, p])), rules }
      },
      async nextAllowed(q, source, kind, now) {
        const issue = await incidents.load(q, source.incidentId)
        if (!issue) return null
        const ended = kind === 'recovery' || kind === 'resolved'
        if (
          (ended && issue.incident.status !== 'resolved') ||
          (!ended && issue.incident.status !== 'open')
        )
          return null
        // A routing edit can restore the same recipients while an obsolete batch is still queued.
        // Only reminders have multiple legitimate rounds with overlapping retries.
        if (
          source.batchId &&
          source.stage !== 'reminder' &&
          !(await q.one(
            'SELECT 1 FROM alert_state WHERE incident_id=? AND rule_id=? AND stage=? AND batch_id=?',
            [source.incidentId, source.ruleId, source.stage, source.batchId],
          ))
        )
          return null
        if (['MAINTENANCE', 'PAUSED', 'PENDING'].includes(issue.current)) return now + 5000
        if (ended) {
          if (kind === 'recovery' && issue.current !== 'UP') return null
          if (
            await q.one(
              'SELECT id FROM incidents WHERE monitor_id=? AND started_at>=? AND id<>? AND (ended_at IS NULL OR notified_at IS NOT NULL) LIMIT 1',
              [source.monitorId, issue.incident.startedAt, source.incidentId],
            )
          )
            return null
        } else if (
          !['DOWN', 'DEGRADED'].includes(issue.current) ||
          (source.status && source.status !== issue.current)
        )
          return null
        const maintenance = await q.one<{ until_time: number | null }>(
          'SELECT MAX(ends_at) AS until_time FROM maintenance_windows WHERE monitor_id=? AND starts_at<=? AND ends_at>?',
          [source.monitorId, now, now],
        )
        if (maintenance?.until_time) return maintenance.until_time
        const direct = source.ruleId.startsWith(directPrefix)
        const match = direct
          ? undefined
          : await q.one<RuleRow>('SELECT * FROM alert_rules WHERE id=? AND enabled=1', [source.ruleId])
        const id = direct ? source.ruleId.slice(directPrefix.length) : match?.policy_id
        if (!id || (direct && issue.monitor.policyId !== id) || (!direct && issue.monitor.policyId))
          return null
        const row = await q.one<PolicyRow>('SELECT * FROM notification_policies WHERE id=?', [id])
        if (!row || (source.policyId && source.policyId !== row.id)) return null
        const active = policy(row)
        if (ended && !active.recovery) return null
        if (!ended) {
          if (match && !matches(rule(match), issue.incident, issue.monitor)) return null
          if (match && issue.incident.startedAt + rule(match).delaySec * 1000 > now)
            return issue.incident.startedAt + rule(match).delaySec * 1000
          if (source.stage?.startsWith('escalation:')) {
            if (!active.escalations.some((s) => escalationKey(s) === source.stage)) return null
          } else if (source.recipientKey && source.recipientKey !== recipientKey(active.channelIds))
            return null
          if (kind === 'reminder') {
            if (!active.repeatSec) return null
            // The interval may change while a reminder is grouped or deferred.
            if (source.repeatFrom !== undefined) {
              const due = source.repeatFrom + Math.max(active.repeatSec, active.cooldownSec) * 1000
              if (due > now) return audibleAt(active, due)
            }
          }
        }
        const allowed = audibleAt(active, now)
        if (ended || allowed > now) return allowed
        return Math.max(
          now,
          await holdUntil(q, issue, now),
          await dependencyDeadline(q, issue.monitor, now),
        )
      },
    }
    ctx.provide('policies', catalog)
    function changed() {
      bus.emit('changed', 'alerts')
      bus.emit('incidents')
    }
    async function savePolicy(body: unknown, existing?: string) {
      const input = policySchema.parse(body)
      const id = existing ?? randomUUID()
      await db.tx(async (q) => {
        const channels = new Set([
          ...input.channelIds,
          ...input.escalations.flatMap((e) => e.channelIds),
          ...(input.fallbackId ? [input.fallbackId] : []),
        ])
        const available = new Set(
          (await q.all<{ id: string }>('SELECT id FROM notification_channels')).map((r) => r.id),
        )
        for (const channel of channels)
          if (!available.has(channel)) throw new Problem(400, 'invalid_channel')
        if (
          input.fallbackId &&
          [...input.channelIds, ...input.escalations.flatMap((e) => e.channelIds)].includes(
            input.fallbackId,
          )
        )
          throw new Problem(400, 'invalid_fallback')
        if (
          input.templateId &&
          !(await q.one('SELECT id FROM notification_templates WHERE id=?', [input.templateId]))
        )
          throw new Problem(400, 'invalid_template')
        const { name, ...config } = input
        const result = await q.run(
          existing
            ? 'UPDATE notification_policies SET name=?,definition=? WHERE id=?'
            : 'INSERT INTO notification_policies(name,definition,id) VALUES(?,?,?)',
          [name, JSON.stringify(config), id],
        )
        if (!result) throw new Problem(404, 'not_found')
        await reschedule(q)
      })
      changed()
      return { ...input, id }
    }
    async function saveRule(body: unknown, existing?: string) {
      const input = ruleSchema.parse(body)
      const id = existing ?? randomUUID()
      await db.tx(async (q) => {
        const { name, enabled, policyId, ...config } = input
        if (!(await q.one('SELECT id FROM notification_policies WHERE id=?', [policyId])))
          throw new Problem(400, 'invalid_policy')
        if (config.monitorIds.length) {
          const available = new Set(
            (await q.all<{ id: string }>('SELECT id FROM monitors')).map((r) => r.id),
          )
          if (config.monitorIds.some((id) => !available.has(id)))
            throw new Problem(400, 'missing_monitor')
        }
        const result = await q.run(
          existing
            ? 'UPDATE alert_rules SET name=?,enabled=?,policy_id=?,definition=? WHERE id=?'
            : 'INSERT INTO alert_rules(name,enabled,policy_id,definition,id) VALUES(?,?,?,?,?)',
          [name, +enabled, policyId, JSON.stringify(config), id],
        )
        if (!result) throw new Problem(404, 'not_found')
        await reschedule(q)
      })
      changed()
      return { ...input, id }
    }
    api.route(ctx, 'GET', '/policies', 'read', async () => [
      ...(await catalog.load(db)).policies.values(),
    ])
    api.route(ctx, 'GET', '/rules', 'read', async () => (await catalog.load(db)).rules)
    api.route(ctx, 'POST', '/policies', 'alerts:write', ({ body }) => savePolicy(body))
    api.route(ctx, 'POST', '/rules', 'alerts:write', ({ body }) => saveRule(body))
    api.route(ctx, 'PUT', '/policies/:id', 'alerts:write', ({ body, params }) =>
      savePolicy(body, params.id),
    )
    api.route(ctx, 'PUT', '/rules/:id', 'alerts:write', ({ body, params }) => saveRule(body, params.id))
    api.route(ctx, 'DELETE', '/policies/:id', 'alerts:write', async ({ params }) => {
      await db.tx(async (q) => {
        const monitors = await q.all<{ definition: string }>('SELECT definition FROM monitors')
        if (
          monitors.some((m) => (JSON.parse(m.definition) as MonitorSettings).policyId === params.id) ||
          (await q.one('SELECT id FROM alert_rules WHERE policy_id=? LIMIT 1', [params.id]))
        )
          throw new Problem(409, 'in_use')
        if (!(await q.run('DELETE FROM notification_policies WHERE id=?', [params.id])))
          throw new Problem(404, 'not_found')
      })
      changed()
    })
    api.route(ctx, 'DELETE', '/rules/:id', 'alerts:write', async ({ params }) => {
      if (!(await db.run('DELETE FROM alert_rules WHERE id=?', [params.id])))
        throw new Problem(404, 'not_found')
      changed()
    })
  },
})
