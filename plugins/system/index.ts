import { definePlugin } from '@pulse/sdk'
export const systemPlugin = definePlugin({
  id: 'system',
  name: 'System health',
  version: '1.0.0',
  protected: true,
  kind: 'service',
  inject: ['api', 'manager', 'db'],
  fields: [],
  apply(ctx) {
    const { api, db, manager } = ctx
    api.route(ctx, 'GET', '/system', 'read', async () => {
      await db.one('SELECT 1')
      const plugins = manager.list()
      return {
        version: '0.1.0',
        uptime: Math.floor(process.uptime()),
        database: db.dialect,
        active: plugins.filter((p) => p.state === 'ACTIVE').length,
        failed: plugins.filter((p) => p.enabled && p.state !== 'ACTIVE').length,
        scheduler: plugins.find((p) => p.id === 'scheduler')?.state ?? 'DISABLED',
      }
    })
  },
})
