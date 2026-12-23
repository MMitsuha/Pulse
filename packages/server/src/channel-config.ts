import { X509Certificate } from 'node:crypto'
import { Problem, type Vault, type Config, type NotifierProvider } from '@pulse/sdk'
import { channelNetworkSchema, type ChannelNetwork, type ChannelNetworkView } from '@pulse/types'
import { hostname } from './network/policy'

export function presentNetwork(p: ChannelNetwork = {}): ChannelNetworkView {
  return {
    allowPrivate: !!p.allowPrivate,
    allowFakeIp: !!p.allowFakeIp,
    allowReserved: !!p.allowReserved,
    hasProxy: !!p.proxyUrl,
    hasCa: !!p.caPem,
  }
}

export function channelTarget(provider: NotifierProvider, config: Config) {
  const target = provider.networkTarget
  if (!target) return
  if (target.type === 'smtp')
    return { host: hostname(String(config[target.field])), port: Number(config.port) }
  const url = new URL(target.type === 'origin' ? target.origin : String(config[target.field]))
  if (!['http:', 'https:'].includes(url.protocol) || !hostname(url.hostname))
    throw new Problem(400, 'invalid_notifier_config')
  return { origin: url.origin, host: hostname(url.hostname) }
}

export function validateChannelNetwork(
  provider: NotifierProvider,
  config: Config,
  network: ChannelNetwork = {},
) {
  if (!Object.values(network).some(Boolean)) return
  const target = channelTarget(provider, config)
  if (!target?.host) throw new Problem(400, 'channel_target_missing')
  if (network.proxyUrl) {
    try {
      const url = new URL(network.proxyUrl)
      if (
        !/^https?:\/\/[^/?#]+\/?$/i.test(network.proxyUrl) ||
        /[\s\\]/u.test(network.proxyUrl) ||
        !hostname(url.hostname) ||
        url.port === '0' ||
        url.pathname !== '/' ||
        ((url.username || url.password) && url.protocol !== 'https:')
      )
        throw new Error()
      decodeURIComponent(url.username)
      decodeURIComponent(url.password)
    } catch {
      throw new Problem(400, 'invalid_channel_proxy')
    }
  }
  if (network.caPem) {
    try {
      if (
        target.origin?.startsWith('http:') ||
        !/^-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----$/.test(network.caPem)
      )
        throw new Error()
      new X509Certificate(network.caPem)
    } catch {
      throw new Problem(400, 'invalid_channel_ca')
    }
  }
}

// Old records contain the provider object alone. A tagged tuple keeps policy
// outside that namespace even for providers with their own "network" field.
export function sealChannel(vault: Vault, id: string, config: Config, network?: ChannelNetwork) {
  return vault.seal(
    network && Object.values(network).some(Boolean) ? [1, config, network] : config,
    'channel:' + id,
  )
}
export function openChannel(
  vault: Vault,
  id: string,
  ciphertext: string,
): { config: Config; network?: ChannelNetwork } {
  const saved = vault.open<Config | [number, Config, ChannelNetwork]>(ciphertext, 'channel:' + id)
  if (!Array.isArray(saved)) return { config: saved }
  if (saved[0] !== 1) throw new Error('unknown_channel_version')
  return { config: saved[1], network: channelNetworkSchema.parse(saved[2]) }
}
