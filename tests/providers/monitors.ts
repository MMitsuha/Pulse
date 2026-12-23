import type { CheckInput, Config, MonitorProvider } from '@pulse/sdk'
import type { Context } from 'cordis'
import { monitorPlugins } from '../../plugins/monitor-providers'

export const registered = new Map<string, MonitorProvider>()
const context = {
  providers: {
    registerMonitor(_ctx: Context, provider: MonitorProvider) {
      if (registered.has(provider.id)) throw new Error('Duplicate monitor')
      registered.set(provider.id, provider)
    },
  },
} as Context
for (const plugin of monitorPlugins) await plugin.apply(context, {})

export function provider(id: string) {
  const result = registered.get(id)
  if (!result) throw new Error('Missing monitor ' + id)
  return result
}

export function input(config: Config, options: Partial<CheckInput> = {}): CheckInput {
  return {
    config,
    now: 60_000,
    intervalSec: 60,
    createdAt: 0,
    lastHeartbeatAt: null,
    signal: new AbortController().signal,
    network: {
      async request() {
        throw new Error('Unexpected request to private target')
      },
      async resolve() {
        throw new Error('Unexpected lookup of private target')
      },
    },
    ...options,
  }
}
