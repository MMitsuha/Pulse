import { definePlugin, type Database } from '@pulse/sdk'
import { detachMonitors, recheckWindows } from './references'
import { migrate } from './migrations'
export function databasePlugin(dialect: Database['dialect'], connect: () => Promise<Database>) {
  return definePlugin({
    id: 'database-' + dialect,
    name: dialect === 'sqlite' ? 'SQLite' : 'PostgreSQL',
    kind: 'infrastructure',
    version: '1.0.0',
    protected: true,
    inject: [],
    fields: [],
    async apply(ctx) {
      const db = await connect()
      ctx.effect(() => () => db.close())
      await migrate(db)
      ctx.provide('db', db)
      ctx.provide('references', { detachMonitors, recheckWindows })
    },
  })
}
