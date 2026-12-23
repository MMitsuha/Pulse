import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import { openChannel } from '@pulse/server'
import { definePlugin, DeliveryError, worker } from '@pulse/sdk'
import { readyParts, confirm } from './sources'
import { insert, summarize, type DeliveryRow, type Part } from './store'

interface Claimed {
  row: DeliveryRow
  parts: Part[]
  lease: string
}
export function createDispatcher(ctx: Context, concurrency: number) {
  const { db, policies, providers, vault, bus, notifierNetwork } = ctx
  const lifecycle = ctx.fiber.signal
  const lock = db.dialect === 'postgres' ? ' FOR UPDATE SKIP LOCKED' : ''
  async function claim(now: number) {
    return db.tx(async (q) => {
      const rows = await q.all<DeliveryRow>(
        `SELECT * FROM deliveries WHERE
    (status IN ('pending','retry') AND due_at<=?) OR (status='sending' AND lease_until<=?)
    ORDER BY due_at,created_at LIMIT ?${lock}`,
        [now, now, concurrency],
      )
      const jobs: Claimed[] = []
      const fallbackPolicies = rows.some((row) => row.kind === 'fallback')
        ? (await policies.load(q)).policies
        : null
      for (const row of rows) {
        const parts = await readyParts(q, row, policies, now, fallbackPolicies)
        if (!parts.length) continue
        const lease = randomUUID()
        const count = await q.run(
          `UPDATE deliveries SET status='sending',attempts=attempts+1,lease_id=?,lease_until=?,payload=?
      WHERE id=? AND (status IN ('pending','retry') OR (status='sending' AND lease_until<=?))`,
          [lease, now + 45000, JSON.stringify(parts), row.id, now],
        )
        if (count) jobs.push({ row, parts, lease })
      }
      return { jobs, changed: rows.length > 0 }
    })
  }
  async function send({ row, parts, lease }: Claimed, now: number) {
    let reloading: AbortSignal | undefined
    try {
      const channel = await db.one<{ provider: string; config: string; enabled: number }>(
        'SELECT * FROM notification_channels WHERE id=?',
        [row.channel_id],
      )
      if (!channel?.enabled) throw new DeliveryError('Channel disabled or missing')
      const provider = providers.notifiers.get(channel.provider)
      if (!provider) throw new DeliveryError('Notification plugin unavailable')
      reloading = provider.lifecycle
      const { config, network: policy } = openChannel(vault, row.channel_id, channel.config)
      const content = summarize(parts)
      if (!provider.capabilities.includes(content.format)) content.format = 'text'
      const signal = AbortSignal.any([lifecycle, AbortSignal.timeout(20000)])
      signal.throwIfAborted()
      const network = notifierNetwork(provider, config, policy)
      await provider.send({ config, network, signal, message: { ...content, idempotencyKey: row.id } })
    } catch (error) {
      const reason = error instanceof DeliveryError ? error.message.slice(0, 300) : 'Delivery failed'
      await db.tx(async (q) => {
        if (lifecycle.aborted || reloading?.aborted) {
          await q.run(
            "UPDATE deliveries SET status='retry',due_at=?,attempts=attempts-1,lease_id=NULL,lease_until=NULL WHERE id=? AND lease_id=?",
            [now, row.id, lease],
          )
          return
        }
        const terminal = row.attempts + 1 >= row.max_attempts
        const due = Math.max(Date.now(), now) + Math.min(300000, 2000 * 2 ** row.attempts)
        const marked = await q.run(
          'UPDATE deliveries SET status=?,error=?,due_at=?,not_before=?,lease_id=NULL,lease_until=NULL WHERE id=? AND lease_id=?',
          [terminal ? 'failed' : 'retry', reason, due, due, row.id, lease],
        )
        if (marked && terminal && row.fallback_id && row.fallback_id !== row.channel_id) {
          for (const part of parts)
            await insert(
              q,
              {
                key: 'fallback:' + (part.source?.batchId ?? row.id) + ':' + row.fallback_id,
                kind: 'fallback',
                channelId: row.fallback_id,
                parentId: row.id,
                at: now,
                maxAttempts: row.max_attempts,
              },
              [part],
            )
        }
      })
      return
    }
    await db.tx((q) => confirm(q, row.id, lease, parts, Math.max(Date.now(), now)))
  }
  async function dispatch(now = Date.now()) {
    const { jobs, changed } = await claim(now)
    const settled = await Promise.allSettled(jobs.map((job) => send(job, now)))
    if (changed) {
      bus.emit('changed', 'notifications')
      bus.emit('incidents')
    }
    for (const result of settled)
      if (result.status === 'rejected')
        ctx.log('error', 'delivery.commit_failed', { error: result.reason })
  }
  return { dispatch }
}
export const dispatcherPlugin = definePlugin({
  id: 'dispatcher',
  name: 'Notification delivery',
  version: '1.0.0',
  kind: 'service',
  fields: [
    {
      key: 'concurrency',
      type: 'number',
      integer: true,
      min: 1,
      max: 64,
      default: 8,
      label: { zh: '同时发送数', en: 'Concurrent deliveries' },
    },
  ],
  inject: ['db', 'policies', 'providers', 'vault', 'bus', 'notifierNetwork', 'log'],
  apply(ctx, config) {
    const dispatcher = createDispatcher(ctx, Math.floor(Number(config.concurrency)))
    ctx.provide('dispatcher', dispatcher)
    const wake = worker(ctx, 500, async () => dispatcher.dispatch())
    ctx.bus.on('deliveries', wake)
  },
})
