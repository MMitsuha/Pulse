import { reviewedExtensions } from './trusted'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createRuntime, registryPlugin } from '@pulse/core'
import {
  backupPlugin,
  incidentPlugin,
  notifierPlugins,
  outboxPlugin,
  dispatcherPlugin,
  channelsPlugin,
  templatesPlugin,
  policiesPlugin,
  alertPlugin,
  statusPagePlugin,
  retentionPlugin,
  monitorPlugins,
  monitorsPlugin,
  schedulerPlugin,
  networkPlugin,
  statisticsPlugin,
  eventsPlugin,
  sqlitePlugin,
  postgresPlugin,
  vaultPlugin,
  authPlugin,
  httpPlugin,
  identityPlugin,
  managementPlugin,
  systemPlugin,
  webPlugin,
} from '@pulse/plugins'
import { logJson } from '@pulse/server'
import type { Logger, PulsePlugin } from '@pulse/sdk'

export interface AppOptions {
  directory: string
  webDirectory?: string
  databaseUrl?: string
  masterKey?: string
  publicOrigin?: string
  setupCode?: string
  allowedHosts?: string[]
  telegramFakeIp?: boolean
  log?: Logger
  extensions?: PulsePlugin[]
}
export async function createApp(options: AppOptions) {
  const { directory, log = logJson } = options
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const runtime = createRuntime(log)
  try {
    const plugins = [
      options.databaseUrl
        ? postgresPlugin(options.databaseUrl)
        : sqlitePlugin(join(directory, 'pulse.db')),
      vaultPlugin(directory, options.masterKey),
      registryPlugin,
      authPlugin,
      httpPlugin(options.publicOrigin),
      identityPlugin(options.setupCode),
      managementPlugin,
      systemPlugin,
      networkPlugin(
        options.allowedHosts ?? [],
        options.telegramFakeIp ? new Map([['telegram', 'https://api.telegram.org']]) : undefined,
      ),
      eventsPlugin,
      statisticsPlugin,
      retentionPlugin,
      ...monitorPlugins,
      monitorsPlugin,
      schedulerPlugin,
      statusPagePlugin,
      incidentPlugin,
      ...notifierPlugins,
      outboxPlugin,
      channelsPlugin,
      templatesPlugin,
      policiesPlugin,
      alertPlugin,
      dispatcherPlugin,
      backupPlugin,
      webPlugin(options.webDirectory ?? resolve('packages/web/dist')),
    ]
    for (const plugin of plugins) await runtime.install(plugin)
    for (const plugin of options.extensions ?? reviewedExtensions) {
      try {
        await runtime.install({ ...plugin, protected: false }, { disabled: true })
      } catch (error) {
        // Keep the original service or navigation route if an optional manifest conflicts.
        log('error', 'plugin.registration_rejected', { plugin: plugin.id, error })
      }
    }
    runtime.ctx.provide('workersReady', true)
    return {
      ...runtime,
      listen: (port = 0, host = '127.0.0.1') => runtime.ctx.get('api')!.listen(port, host),
    }
  } catch (error) {
    await runtime.stop()
    throw error
  }
}
export type App = Awaited<ReturnType<typeof createApp>>
