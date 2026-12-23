import { definePlugin, Problem } from '@pulse/sdk'
import { decrypt, encrypt, exportRequest, restoreRequest } from './archive'
import { readSnapshot, validateSnapshot } from './snapshot'
import { restoreSnapshot } from './restore'

export const backupPlugin = definePlugin({
  id: 'backup',
  name: 'Encrypted configuration backups',
  version: '1.0.0',
  kind: 'service',
  protected: true,
  inject: ['api', 'db', 'vault', 'providers', 'manager', 'bus'],
  fields: [],
  apply(ctx) {
    const { api, db, vault, providers, manager, bus } = ctx
    let busy = false
    async function run<T>(work: () => Promise<T>) {
      if (busy) throw new Problem(409, 'backup_busy')
      busy = true
      try {
        return await work()
      } finally {
        busy = false
      }
    }

    api.route(ctx, 'POST', '/backup/export', 'admin', ({ body }) =>
      run(async () => {
        const { passphrase } = exportRequest.parse(body)
        const data = validateSnapshot(await readSnapshot(db, vault), manager)
        return encrypt(data, passphrase)
      }),
    )

    api.route(ctx, 'POST', '/backup/restore', 'admin', ({ user, body }) =>
      run(async () => {
        const { passphrase, backup } = restoreRequest.parse(body)
        const data = validateSnapshot(await decrypt(backup, passphrase), manager, providers)
        const result = await restoreSnapshot(db, vault, providers, data, user!.id).catch((error) => {
          if (error instanceof Problem) throw error
          // Driver diagnostics may quote row values. Keep them out of any configured logger.
          throw new Problem(500, 'backup_restore_failed')
        })
        for (const topic of [
          'monitors',
          'alerts',
          'notifications',
          'status',
          'plugins',
          'settings',
        ] as const)
          bus.emit('changed', topic)
        return result
      }),
    )
  },
})
