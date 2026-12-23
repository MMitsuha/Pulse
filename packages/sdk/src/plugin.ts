import type { Config, Field, Navigation, PluginKind, ExtensionPage, ChannelNetwork } from '@pulse/types'
import type { Context } from 'cordis'
import type { MonitorProvider, NotifierProvider, Network, ProviderRegistry } from './providers'

declare module 'cordis' {
  interface Context {
    providers: ProviderRegistry
    network: Network
    notifierNetwork: (provider: NotifierProvider, config: Config, policy?: ChannelNetwork) => Network
    monitorNetwork: (
      fields: Field[],
      job: { config: Config; allowPrivate: boolean; allowReserved?: boolean },
    ) => Network
  }
}
export interface PulsePlugin {
  id: string
  name: string
  kind: PluginKind
  version: string
  inject: string[]
  fields: Field[]
  protected?: boolean
  navigation?: Navigation
  page?: (ctx: Context, config: Config) => Promise<ExtensionPage>
  apply(ctx: Context, config: Config): void | (() => unknown) | Promise<void | (() => unknown)>
}
export function definePlugin(definition: PulsePlugin): PulsePlugin {
  return definition
}
export function defineMonitor(provider: MonitorProvider, version = '1.0.0'): PulsePlugin {
  return definePlugin({
    id: 'monitor-' + provider.id,
    name: provider.name,
    kind: 'monitor',
    version,
    inject: ['providers'],
    fields: [],
    apply(ctx) {
      ctx.providers.registerMonitor(ctx, provider)
    },
  })
}
export function defineNotifier(provider: NotifierProvider, version = '1.0.0'): PulsePlugin {
  return definePlugin({
    id: 'notifier-' + provider.id,
    name: provider.name,
    kind: 'notifier',
    version,
    inject: ['providers'],
    fields: [],
    apply(ctx) {
      ctx.providers.registerNotifier(ctx, provider)
    },
  })
}
