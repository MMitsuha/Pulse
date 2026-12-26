import { openChannel } from '@pulse/server'
import type { Vault } from '@pulse/sdk'
import { randomUUID } from 'node:crypto'
import { telegramBody } from '../notifier-telegram/message'
import type { Delivery, DeliveryKind, DeliveryStatus } from '@pulse/types'
import {
  Problem,
  requireValue,
  type Query,
  type Enqueue,
  type Outbox,
  type MessageSource,
  type Rendered,
  type Database,
} from '@pulse/sdk'
export interface Part {
  provider?: string
  message: Rendered
  source?: MessageSource
  kind: DeliveryKind
}
export interface DeliveryRow {
  id: string
  channel_id: string
  channel_name: string
  status: DeliveryStatus
  kind: DeliveryKind
  payload: string
  attempts: number
  max_attempts: number
  created_at: number
  due_at: number
  sent_at: number | null
  error: string | null
  fallback_id: string | null
  lease_id: string | null
  parent_id: string | null
}
export function summarize(parts: Part[]): Rendered {
  // Format each source before aggregation, including when estimating batch size.
  // Keep the original message intact so a fallback can use a different transport.
  const messages = parts.map(({ message, source, provider }) =>
    provider === 'telegram' && source?.monitorGroup
      ? { ...message, body: telegramBody(message, source.monitorGroup, source.language) }
      : message,
  )
  const first = messages[0]
  if (parts.length === 1) return first
  return {
    title: 'Pulse · ' + parts.length + (parts[0].source?.language === 'zh' ? ' 条事件' : ' events'),
    body: messages.map((message) => message.title + '\n' + message.body).join('\n\n'),
    severity: first.severity,
    format: first.format,
  }
}
export function toDelivery(row: DeliveryRow): Delivery {
  const parts: Part[] = JSON.parse(row.payload)
  const content = summarize(parts)
  return {
    id: row.id,
    channelId: row.channel_id,
    channelName: row.channel_name,
    kind: row.kind,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    createdAt: row.created_at,
    dueAt: row.due_at,
    sentAt: row.sent_at,
    error: row.error,
    parentId: row.parent_id,
    title: content.title,
    body: content.body,
    incidentIds: parts.flatMap((p) => (p.source ? [p.source.incidentId] : [])),
  }
}
export async function insert(q: Query, job: Omit<Enqueue, 'message' | 'source'>, parts: Part[]) {
  const id = randomUUID()
  const channel = await q.one<{ name: string; provider: string }>(
    'SELECT name,provider FROM notification_channels WHERE id=?',
    [job.channelId],
  )
  const dueAt = job.at + (job.group?.seconds ?? 0) * 1000
  const created = await q.run(
    `INSERT INTO deliveries(id,dedup_key,group_key,channel_id,channel_name,kind,status,payload,fallback_id,attempts,max_attempts,created_at,due_at,parent_id,not_before)
  VALUES(?,?,?,?,?,?,'pending',?,?,0,?,?,?,?,?) ON CONFLICT(dedup_key) DO NOTHING`,
    [
      id,
      job.key,
      job.group?.key ?? null,
      job.channelId,
      channel?.name ?? 'Unavailable',
      job.kind,
      JSON.stringify(parts.map((part) => ({ ...part, provider: channel?.provider }))),
      job.fallbackId ?? null,
      job.maxAttempts,
      job.at,
      dueAt,
      job.parentId ?? null,
      dueAt,
    ],
  )
  if (!created)
    return requireValue(
      await q.one<{ id: string }>('SELECT id FROM deliveries WHERE dedup_key=?', [job.key]),
    ).id
  for (const part of parts) if (part.source) await addSource(q, id, part.source)
  return id
}
export async function addSource(q: Query, id: string, source: MessageSource) {
  await q.run(
    'INSERT INTO delivery_sources(delivery_id,incident_id,monitor_id,rule_id,stage,policy_id,batch_id) VALUES(?,?,?,?,?,?,?) ON CONFLICT(delivery_id,incident_id) DO NOTHING',
    [
      id,
      source.incidentId,
      source.monitorId,
      source.ruleId,
      source.stage ?? null,
      source.policyId ?? null,
      source.batchId ?? null,
    ],
  )
}
export function createOutbox(db: Database, vault: Vault): Outbox {
  return {
    async enqueue(q, job) {
      const { source, message, kind } = job
      const part: Part = { source, message, kind }
      if (job.group && source) {
        // Stateful Telegram messages belong to one incident. Keep their
        // grouping delay but don't merge independent edit targets.
        const tg = await q.one<{ config: string }>(
          "SELECT config FROM notification_channels WHERE id=? AND provider='telegram'",
          [job.channelId],
        )
        if (tg) {
          const { config } = openChannel(vault, job.channelId, tg.config)
          if (config.bindings || config.consoleUrl || (config.mode && config.mode !== 'new'))
            return insert(q, job, [part])
        }
        // A deferral moves due_at, but must not extend the original grouping window.
        // Several batches may be created on the same tick. Prefer the smaller
        // one on a tie so a full batch doesn't force every later event to send alone.
        const row = await q.one<DeliveryRow>(
          `SELECT * FROM deliveries WHERE group_key=? AND status='pending'
      AND attempts=0 AND not_before>? AND channel_id=? ORDER BY created_at DESC,LENGTH(payload),id LIMIT 1${db.dialect === 'postgres' ? ' FOR UPDATE' : ''}`,
          [job.group.key, job.at, job.channelId],
        )
        if (row) {
          const parts: Part[] = JSON.parse(row.payload)
          if (parts.some((p) => p.source?.batchId === source.batchId)) return row.id
          // Channels cannot change providers. Do not mix pre-upgrade payloads
          // lacking this snapshot with new notifications.
          const provider = parts[0]?.provider
          if (
            !provider ||
            parts.length >= 20 ||
            parts.some((p) => p.source?.incidentId === source.incidentId)
          )
            return insert(q, job, [part])
          const next = [...parts, { ...part, provider }]
          const summary = summarize(next)
          if (
            summary.body.length <= 1800 &&
            // A grouped alert can go to a byte-limited plain text fallback channel.
            Buffer.byteLength(summary.title + '\n' + summary.body) <= 2048
          ) {
            await q.run('UPDATE deliveries SET payload=? WHERE id=?', [JSON.stringify(next), row.id])
            await addSource(q, row.id, source)
            return row.id
          }
        }
      }
      return insert(q, job, [part])
    },
    resend(id) {
      return db.tx(async (q) => {
        const row = requireValue(await q.one<DeliveryRow>('SELECT * FROM deliveries WHERE id=?', [id]))
        if (!['sent', 'failed', 'cancelled'].includes(row.status))
          throw new Problem(409, 'delivery_in_progress')
        if (
          !(await q.one('SELECT id FROM notification_channels WHERE id=? AND enabled=1', [
            row.channel_id,
          ]))
        )
          throw new Problem(409, 'channel_unavailable')
        const parts: Part[] = JSON.parse(row.payload)
        return insert(
          q,
          {
            key: 'manual:' + randomUUID(),
            kind: 'manual',
            channelId: row.channel_id,
            at: Date.now(),
            maxAttempts: row.max_attempts,
            parentId: id,
          },
          parts.map((p) => ({ ...p, kind: 'manual' })),
        )
      })
    },
  }
}
