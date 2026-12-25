import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import { definePlugin, Problem, worker, type Query, type Issue, type MessageSource } from '@pulse/sdk'
import type {
  AlertRule,
  NotificationPolicy,
  NotificationTemplate,
  TemplateVars,
  DeliveryKind,
} from '@pulse/types'
import { candidates } from './catalog'
import { holdUntil } from './hold'
import { dependencyDeadline } from './dependencies'
import { notificationDetails } from './notification'
import { groupLabel, placesGroup } from '../templates/group'
import { audibleAt, matches, recipientKey, escalationKey } from './timing'

interface Marker {
  stage: string
  fired_at: number
  sequence: number
  sent_at: number | null
  policy_id: string | null
  recipient_key: string | null
  batch_id: string | null
}
function variables({ incident: i, current }: Issue, now: number, kind: DeliveryKind): TemplateVars {
  const elapsed = Math.max(
    0,
    Math.floor(((i.endedAt ?? now) - (i.firstFailureAt ?? i.startedAt)) / 1000),
  )
  const duration =
    (elapsed >= 3600 ? Math.floor(elapsed / 3600) + 'h ' : '') +
    (Math.floor(elapsed / 60) % 60) +
    'm ' +
    (elapsed % 60) +
    's'
  return {
    'monitor.name': i.monitorName,
    'incident.id': i.id,
    'incident.duration': duration,
    'incident.firstFailureAt': new Date(i.firstFailureAt ?? i.startedAt).toISOString(),
    'incident.detectedAt': new Date(i.startedAt).toISOString(),
    'incident.startedAt': new Date(i.startedAt).toISOString(),
    kind,
    severity: i.severity,
    failures: String(i.failures),
    status: kind === 'resolved' ? 'RESOLVED' : kind === 'recovery' ? 'UP' : current,
    message:
      kind === 'recovery'
        ? 'Service recovered'
        : kind === 'resolved'
          ? 'Incident manually resolved'
          : i.message,
  }
}
interface Evaluation {
  ctx: Context
  q: Query
  issue: Issue
  rule: AlertRule
  policy: NotificationPolicy
  now: number
  blockedUntil: number
}
async function evaluateRule({ ctx, q, issue, rule, policy, now, blockedUntil }: Evaluation) {
  const { incident: i } = issue
  const records = await q.all<Marker>('SELECT * FROM alert_state WHERE incident_id=? AND rule_id=?', [
    i.id,
    rule.id,
  ])
  const markers = new Map(
    records
      .filter(
        (r) =>
          r.fired_at > 0 &&
          (!r.policy_id || r.policy_id === policy.id) &&
          (!r.recipient_key ||
            r.stage.startsWith('escalation:') ||
            r.stage === 'recovery' ||
            r.recipient_key === recipientKey(policy.channelIds)),
      )
      .map((r) => [r.stage, r]),
  )
  const initial = markers.get('initial')
  const ended = i.endedAt !== null
  if (!rule.enabled) return Infinity
  let recoveryChannels: string[] | undefined
  if (ended) {
    if (!policy.recovery || markers.has('recovery')) return Infinity
    // A cancelled initial retry can leave an escalation as the only confirmed delivery.
    const recipients = await q.all<{ channel_id: string; status: string }>(
      `SELECT DISTINCT d.channel_id,d.status FROM delivery_sources s JOIN deliveries d ON s.delivery_id=d.id
     WHERE s.incident_id=? AND s.rule_id=? AND (s.policy_id IS NULL OR s.policy_id=?) AND (s.stage IS NULL OR s.stage<>'recovery')
      AND d.status IN ('sent','sending') AND d.kind<>'manual'`,
      [i.id, rule.id, policy.id],
    )
    // Never infer delivery from a lease. A late acknowledgment will wake this incident.
    if (recipients.some((r) => r.status === 'sending')) return now + 1000
    if (!recipients.length) return Infinity
    if (i.resolution === 'recovered') {
      if (
        await q.one(
          'SELECT id FROM incidents WHERE monitor_id=? AND started_at>=? AND id<>? AND notified_at IS NOT NULL LIMIT 1',
          [i.monitorId, i.startedAt, i.id],
        )
      )
        return Infinity
      if (issue.monitor.flap?.suppress && issue.flappingSince != null) return now + 5000
      if (
        issue.current !== 'UP' ||
        (await q.one(
          'SELECT id FROM incidents WHERE monitor_id=? AND started_at>=? AND id<>? AND ended_at IS NULL LIMIT 1',
          [i.monitorId, i.startedAt, i.id],
        ))
      )
        return Infinity
    }
    recoveryChannels = recipients.map((r) => r.channel_id)
  }
  if (
    !ended &&
    (!matches(rule, i, issue.monitor) || i.status !== 'open' || i.lastStatus !== issue.current)
  )
    return Infinity
  let start = i.startedAt + rule.delaySec * 1000
  if (!ended && !initial && policy.cooldownSec) {
    const prev = await q.one<{ last: number | null }>(
      `SELECT MAX(s.sent_at) AS last FROM alert_state s JOIN incidents i ON s.incident_id=i.id
    WHERE s.rule_id=? AND s.stage='initial' AND i.monitor_id=? AND i.id<>?`,
      [rule.id, i.monitorId, i.id],
    )
    if (prev?.last) start = Math.max(start, prev.last + policy.cooldownSec * 1000)
  }
  const eligible = audibleAt(policy, ended || initial ? now : Math.max(now, start))
  if (eligible > now) return eligible
  if (!initial && blockedUntil) return blockedUntil
  const template = policy.templateId
    ? await q.one<NotificationTemplate>('SELECT * FROM notification_templates WHERE id=?', [
        policy.templateId,
      ])
    : null
  let details: TemplateVars['builtIn']
  async function fire(stage: string, kind: DeliveryKind, channelIds: string[], repeatFrom?: number) {
    const sequence = (markers.get(stage)?.sequence ?? 0) + 1
    const group = groupLabel(issue.monitor.group, policy.language)
    const source: MessageSource = {
      language: policy.language,
      incidentId: i.id,
      ruleId: rule.id,
      monitorId: i.monitorId,
      policyId: policy.id,
      stage,
      sequence,
      repeatFrom,
      batchId: randomUUID(),
      recipientKey: recipientKey(channelIds),
      status: issue.current,
    }
    const vars = { ...variables(issue, now, kind), 'monitor.group': group }
    let rendered
    try {
      if (template) rendered = ctx.templates.render(template, vars)
    } catch (error) {
      if (!(error instanceof Problem)) throw error
      await q.run('INSERT INTO incident_history(id,incident_id,at,kind,detail) VALUES(?,?,?,?,?)', [
        randomUUID(),
        i.id,
        now,
        'template_error',
        error.code,
      ])
    }
    if (!rendered || !template || !placesGroup(template)) source.monitorGroup = group
    if (!rendered) {
      details ??= await notificationDetails(q, issue, policy.language)
      rendered = ctx.templates.render(null, { ...vars, builtIn: details })
    }
    const message = { ...rendered, severity: i.severity }
    for (const channelId of new Set(channelIds)) {
      const groupKey = [
        rule.id,
        policy.id,
        channelId,
        stage,
        kind,
        i.severity,
        source.recipientKey,
        policy.groupSec,
        policy.maxAttempts,
        policy.fallbackId,
        ...(policy.language === 'zh' ? ['zh'] : []),
      ].join(':')
      await ctx.outbox.enqueue(q, {
        key: source.batchId + ':' + channelId,
        kind,
        channelId,
        message,
        at: now,
        maxAttempts: policy.maxAttempts,
        fallbackId: stage === 'recovery' ? null : policy.fallbackId,
        source,
        group: policy.groupSec ? { key: groupKey, seconds: policy.groupSec } : undefined,
      })
    }
    await q.run(
      `INSERT INTO alert_state(incident_id,rule_id,stage,fired_at,sequence,policy_id,recipient_key,batch_id) VALUES(?,?,?,?,?,?,?,?)
    ON CONFLICT(incident_id,rule_id,stage) DO UPDATE SET fired_at=excluded.fired_at,sequence=excluded.sequence,
    sent_at=NULL,policy_id=excluded.policy_id,recipient_key=excluded.recipient_key,batch_id=excluded.batch_id`,
      [i.id, rule.id, stage, now, sequence, policy.id, source.recipientKey, source.batchId],
    )
    markers.set(stage, {
      stage,
      fired_at: now,
      sequence,
      sent_at: null,
      policy_id: policy.id,
      recipient_key: source.recipientKey,
      batch_id: source.batchId,
    })
  }
  if (recoveryChannels) {
    await fire('recovery', i.resolution === 'recovered' ? 'recovery' : 'resolved', recoveryChannels)
    return Infinity
  }
  if (!initial) await fire('initial', 'initial', policy.channelIds)
  let next = Infinity
  for (const step of policy.escalations) {
    const stage = escalationKey(step)
    if (markers.has(stage)) continue
    const due = Math.max(i.startedAt + step.afterSec * 1000, blockedUntil)
    if (due <= now) await fire(stage, 'escalation', step.channelIds)
    else next = Math.min(next, due)
  }
  if (policy.repeatSec > 0) {
    const interval = Math.max(policy.repeatSec, policy.cooldownSec) * 1000
    const last = markers.get('reminder') ?? markers.get('initial')!
    if (last.sent_at != null) {
      const due = Math.max(last.sent_at + interval, blockedUntil)
      if (due <= now) await fire('reminder', 'reminder', policy.channelIds, last.sent_at)
      else next = Math.min(next, due)
    }
  }
  return next
}
export function createEvaluator(ctx: Context) {
  const { incidents, db, bus, policies } = ctx
  async function evaluate(now = Date.now()) {
    const due = await db.all<{ incident_id: string }>(
      'SELECT incident_id FROM alert_work WHERE due_at<=? ORDER BY due_at LIMIT 100',
      [now],
    )
    if (!due.length) return
    const catalog = await policies.load(db)
    for (const { incident_id: id } of due) {
      try {
        await db.tx(async (q) => {
          const lock = db.dialect === 'postgres' ? ' FOR UPDATE' : ''
          if (
            !(await q.one(
              'SELECT incident_id FROM alert_work WHERE incident_id=? AND due_at<=?' + lock,
              [id, now],
            ))
          )
            return
          const issue = await incidents.load(q, id)
          let next = Infinity
          if (issue && issue.incident.status !== 'acknowledged') {
            const window = await q.one<{ until_at: number | null }>(
              'SELECT MAX(ends_at) AS until_at FROM maintenance_windows WHERE monitor_id=? AND starts_at<=? AND ends_at>?',
              [issue.incident.monitorId, now, now],
            )
            if (window?.until_at) next = window.until_at
            else if (issue.current === 'PAUSED' || issue.current === 'MAINTENANCE') next = now + 60000
            else {
              const blockedUntil =
                issue.incident.endedAt === null
                  ? Math.max(
                      await dependencyDeadline(q, issue.monitor, now),
                      await holdUntil(q, issue, now),
                    )
                  : 0
              for (const rule of candidates(issue, catalog.rules)) {
                const policy = catalog.policies.get(rule.policyId)
                if (policy)
                  next = Math.min(
                    next,
                    await evaluateRule({ ctx, q, issue, rule, policy, now, blockedUntil }),
                  )
              }
            }
          }
          if (Number.isFinite(next))
            await q.run('UPDATE alert_work SET due_at=? WHERE incident_id=?', [next, id])
          else await q.run('DELETE FROM alert_work WHERE incident_id=?', [id])
        })
      } catch (error) {
        ctx.log('error', 'alert.evaluation_failed', { error })
        await db.run('UPDATE alert_work SET due_at=? WHERE incident_id=? AND due_at<=?', [
          now + 5000,
          id,
          now,
        ])
      }
    }
    bus.emit('deliveries')
    bus.emit('changed', 'notifications')
  }
  return { evaluate }
}
export const alertPlugin = definePlugin({
  id: 'alert',
  name: 'Alert engine',
  kind: 'service',
  version: '1.0.0',
  inject: ['db', 'incidents', 'policies', 'outbox', 'templates', 'log', 'bus'],
  fields: [],
  apply(ctx) {
    const alerts = createEvaluator(ctx)
    ctx.provide('alerts', alerts)
    const wake = worker(ctx, 500, async () => alerts.evaluate())
    ctx.bus.on('incidents', wake)
  },
})
