import { NetworkError, type Network, type NotifierProvider, type Config } from '@pulse/sdk'
import type { ChannelNetwork } from '@pulse/types'
import { channelTarget } from '../channel-config'
import { createNetwork } from './index'
import { hostname } from './policy'
import { openTunnel } from './tunnel'

export function channelTransport(
  base: Network,
  allowedHosts: string[],
  provider: NotifierProvider,
  config: Config,
  policy: ChannelNetwork = {},
): Network {
  if (!Object.values(policy).some(Boolean)) return base
  const target = channelTarget(provider, config)
  if (!target?.host) throw new NetworkError('Destination not permitted')
  const { host, origin, port } = target
  const scoped = createNetwork(allowedHosts, { channel: { host, policy } })
  if (origin) {
    return {
      resolve: base.resolve,
      request: async (url, options) => {
        if (new URL(url).origin !== origin) throw new NetworkError('Destination not permitted')
        return scoped.request(url, options)
      },
    }
  }
  const proxy = policy.proxyUrl
  let approved: string | undefined
  return {
    caPem: policy.caPem ?? undefined,
    request: base.request,
    async resolve(name, signal) {
      if (hostname(name) !== host) throw new NetworkError('Destination not permitted')
      const pin = await scoped.resolve(name, signal)
      approved = pin.address
      return pin
    },
    tunnel: proxy
      ? async (address, destinationPort, signal) => {
          if (!approved || approved !== address || destinationPort !== port)
            throw new NetworkError('Destination not permitted')
          return openTunnel(proxy, address, destinationPort, signal, allowedHosts, !!policy.allowPrivate)
        }
      : undefined,
  }
}
