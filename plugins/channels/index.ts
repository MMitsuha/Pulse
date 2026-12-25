import { telegramRoutes } from '../notifier-telegram/actions'
import { randomUUID } from 'node:crypto'
import {
  definePlugin,
  guardDestination,
  isSensitive,
  mergeSecrets,
  publicConfig,
  Problem,
  requireValue,
  type Query,
} from '@pulse/sdk'
import {
  openChannel,
  sealChannel,
  validateChannelNetwork,
  presentNetwork,
  channelTarget,
} from '@pulse/server'
import { channelSchema, type NotificationPolicy } from '@pulse/types'

interface Row {
  id: string
  name: string
  enabled: number
  provider: string
  config: string
}
export const channelsPlugin = definePlugin({
  id: 'channels',
  name: 'Notification channels',
  kind: 'service',
  version: '1.0.0',
  inject: ['api', 'db', 'vault', 'bus', 'providers', 'outbox', 'notifierNetwork', 'auth'],
  fields: [],
  apply(ctx) {
    telegramRoutes(ctx)
    const { api, db, vault, bus, providers, outbox } = ctx
    const decode = (row: Row) => openChannel(vault, row.id, row.config)
    async function lockChannel(q: Query, id: string) {
      const lock = db.dialect === 'postgres' ? ' FOR UPDATE' : ''
      return requireValue(
        await q.one<Row>('SELECT * FROM notification_channels WHERE id=?' + lock, [id]),
      )
    }
    async function save(body: unknown, existing?: string) {
      const { provider, config, clearSecrets, name, enabled, network } = channelSchema.parse(body)
      const plugin = requireValue(providers.notifiers.get(provider), 'provider_unavailable')
      const id = existing ?? randomUUID()
      await db.tx(async (q) => {
        const row = existing ? await lockChannel(q, id) : undefined
        if (row?.provider && row.provider !== provider) throw new Problem(409, 'provider_immutable')
        const previous = row ? decode(row) : undefined
        const prior = previous?.config ?? {}
        for (const key of clearSecrets)
          if (plugin.fields.some((f) => f.key === key && isSensitive(f) && !f.destination))
            delete prior[key]
        let normalized
        try {
          normalized = plugin.validate(mergeSecrets(plugin.fields, config, prior))
        } catch (error) {
          if (error instanceof Problem) throw error
          throw new Problem(400, 'invalid_notifier_config')
        }
        guardDestination(plugin.fields, prior, config, normalized)
        const changed =
          previous &&
          JSON.stringify(channelTarget(plugin, prior)) !==
            JSON.stringify(channelTarget(plugin, normalized))
        const policy = { ...(changed ? {} : previous?.network), ...network }
        validateChannelNetwork(plugin, normalized, policy)
        const encrypted = sealChannel(vault, id, normalized, policy)
        if (existing)
          await q.run('UPDATE notification_channels SET name=?,enabled=?,config=? WHERE id=?', [
            name,
            +enabled,
            encrypted,
            id,
          ])
        else
          await q.run(
            'INSERT INTO notification_channels(id,name,provider,enabled,config,created_at) VALUES(?,?,?,?,?,?)',
            [id, name, provider, +enabled, encrypted, Date.now()],
          )
      })
      bus.emit('changed', 'notifications', id)
      return { id }
    }
    api.route(ctx, 'GET', '/channels', 'read', async ({ user }) => {
      const rows = await db.all<Row>('SELECT * FROM notification_channels ORDER BY created_at')
      return rows.map((row) => {
        const fields = providers.notifiers.get(row.provider)?.fields ?? []
        const stored = user?.role === 'admin' && !user.scopes ? decode(row) : undefined
        const config = stored?.config ?? {}
        return {
          id: row.id,
          name: row.name,
          provider: row.provider,
          enabled: !!row.enabled,
          config: publicConfig(fields, config),
          ...(stored ? { network: presentNetwork(stored.network) } : {}),
          configuredSecrets: fields
            .filter((f) => isSensitive(f) && config[f.key] != null)
            .map((f) => f.key),
        }
      })
    })
    api.route(ctx, 'POST', '/channels', 'admin', ({ body }) => save(body))
    api.route(ctx, 'PUT', '/channels/:id', 'admin', ({ body, params }) => save(body, params.id))
    api.route(ctx, 'POST', '/channels/:id/test', 'admin', async ({ params }) => {
      const id = await db.tx(async (q) => {
        const channel = await lockChannel(q, params.id)
        if (!channel.enabled || !providers.notifiers.has(channel.provider))
          throw new Problem(409, 'channel_unavailable')
        return outbox.enqueue(q, {
          channelId: channel.id,
          key: 'test:' + randomUUID(),
          at: Date.now(),
          maxAttempts: 1,
          kind: 'test',
          message: {
            title: 'Pulse · Test',
            body: 'Notification channel test · ' + new Date().toISOString(),
            severity: 'Info',
            format: 'text',
          },
        })
      })
      bus.emit('deliveries')
      bus.emit('changed', 'notifications', id)
      return { id }
    })
    api.route(ctx, 'DELETE', '/channels/:id', 'admin', async ({ params }) => {
      await db.tx(async (q) => {
        await lockChannel(q, params.id)
        const rows = await q.all<{ definition: string }>('SELECT definition FROM notification_policies')
        for (const row of rows) {
          const p = JSON.parse(row.definition) as NotificationPolicy
          if (
            [p.fallbackId, ...p.channelIds, ...p.escalations.flatMap((e) => e.channelIds)].includes(
              params.id,
            )
          )
            throw new Problem(409, 'in_use')
        }
        if (
          await q.one(
            "SELECT id FROM deliveries WHERE (channel_id=? OR fallback_id=?) AND status IN ('pending','sending','retry') LIMIT 1",
            [params.id, params.id],
          )
        )
          throw new Problem(409, 'in_use')
        if (!(await q.run('DELETE FROM notification_channels WHERE id=?', [params.id])))
          throw new Problem(404, 'not_found')
      })
      bus.emit('changed', 'notifications', params.id)
    })
  },
})
