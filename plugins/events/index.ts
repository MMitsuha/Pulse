import { definePlugin, type Journal } from '@pulse/sdk'
export const eventsPlugin = definePlugin({
  id: 'events',
  name: 'Event journal',
  kind: 'service',
  protected: true,
  version: '1.0.0',
  fields: [],
  inject: [],
  apply(ctx) {
    const journal: Journal = {
      async append(q, event) {
        const kind = event.configuration
          ? 'configuration'
          : event.status !== event.previous
            ? 'transition'
            : 'observation'
        await q.run('INSERT INTO events(monitor_id,kind,at,payload) VALUES(?,?,?,?)', [
          event.monitorId,
          kind,
          event.at,
          JSON.stringify(event),
        ])
      },
    }
    ctx.provide('journal', journal)
  },
})
