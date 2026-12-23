import { definePlugin } from '@pulse/sdk'
import { createMonitorService } from './jobs'
import { monitorRoutes } from './routes'
export const monitorsPlugin = definePlugin({
  id: 'monitors',
  name: 'Monitor management',
  kind: 'service',
  version: '1.0.0',
  protected: true,
  inject: [
    'api',
    'auth',
    'db',
    'references',
    'manager',
    'vault',
    'providers',
    'bus',
    'journal',
    'metrics',
  ],
  fields: [],
  apply(ctx) {
    ctx.provide('monitors', createMonitorService(ctx))
    monitorRoutes(ctx)
    const { bus, db } = ctx
    bus.on('changed', (topic, id) => {
      if (topic !== 'plugins' || !id?.startsWith('monitor-')) return
      return ctx.fiber.task<void>(async () => {
        const now = Date.now()
        await db.run(
          "UPDATE monitors SET due_at=? WHERE provider=? AND paused=0 AND status<>'MAINTENANCE' AND due_at>?",
          [now, id.slice('monitor-'.length), now],
        )
        bus.emit('results')
      })
    })
  },
})
