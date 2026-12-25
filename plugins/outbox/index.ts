import { definePlugin, requireValue, type Principal } from '@pulse/sdk'
import { createOutbox, toDelivery, type DeliveryRow } from './store'
import { listDeliveries } from './query'
function present(row: DeliveryRow, user: Principal | null) {
  const delivery = toDelivery(row)
  return user?.role === 'admin' && !user.scopes ? delivery : { ...delivery, body: '' }
}
export const outboxPlugin = definePlugin({
  id: 'outbox',
  name: 'Delivery outbox',
  version: '1.0.0',
  kind: 'service',
  protected: true,
  inject: ['api', 'db', 'bus', 'vault'],
  fields: [],
  apply(ctx) {
    const { db, api, bus } = ctx
    const outbox = createOutbox(db, ctx.vault)
    ctx.provide('outbox', outbox)
    api.route(ctx, 'GET', '/deliveries', 'read', async ({ query, user }) => {
      const rows = await listDeliveries(db, query)
      return rows.map((row) => present(row, user))
    })
    api.route(ctx, 'GET', '/deliveries/:id', 'read', async ({ params, user }) => {
      const row = requireValue(
        await db.one<DeliveryRow>('SELECT * FROM deliveries WHERE id=?', [params.id]),
      )
      return present(row, user)
    })
    api.route(ctx, 'POST', '/deliveries/:id/resend', 'admin', async ({ params }) => {
      const id = await outbox.resend(params.id)
      bus.emit('deliveries')
      bus.emit('changed', 'notifications', id)
      return { id }
    })
  },
})
