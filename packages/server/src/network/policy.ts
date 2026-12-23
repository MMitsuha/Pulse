import type { ChannelNetwork } from '@pulse/types'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { domainToASCII } from 'node:url'
import ipaddr from 'ipaddr.js'
import { NetworkError, type Network } from '@pulse/sdk'

const metadataNames = new Set([
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'metadata.azure.internal',
  'instance-data',
  'instance-data.ec2.internal',
  'metadata.tencentyun.com',
  'metadata.packet.net',
])
const platformAddresses = new Set(['168.63.129.16', 'fd20:ce::254', 'fd00::a9fe:a9fe'])
const awsLocal = ipaddr.IPv6.parseCIDR('fd00:ec2::/32')
const fakeIpPool = ipaddr.IPv4.parseCIDR('198.18.0.0/15')
const globalIPv6 = ipaddr.IPv6.parseCIDR('2000::/3')

export function hostname(value: string) {
  if (!value || value.length > 1024 || /[\s%/@?#\\]/.test(value)) return ''
  const bare = value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value
  if (isIP(bare) === 6) return ipaddr.IPv6.parse(bare).toString()
  const name = value.replace(/\.$/, '')
  if (isIP(name) === 4) return name
  const ascii = domainToASCII(name)
  if (!ascii || ascii.length > 253 || isIP(ascii)) return ''
  if (ascii.split('.').some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) return ''
  return ascii
}

function approve(
  address: string,
  family: number,
  allowPrivate: boolean,
  allowReserved: boolean,
  allowFakeIp?: boolean,
) {
  if ((family !== 4 && family !== 6) || isIP(address) !== family || address.includes('%')) {
    throw new NetworkError('Invalid address')
  }
  const ip = ipaddr.parse(address)
  const range = ip.range()
  // Some platform addresses look like ordinary unicast or unique-local addresses.
  if (platformAddresses.has(ip.toString()) || (ip instanceof ipaddr.IPv6 && ip.match(awsLocal))) {
    throw new NetworkError('Destination not permitted')
  }
  // For channels Fake-IP and other reserved ranges have separate grants.
  // Monitors retain their existing combined reserved-address permission.
  if (allowFakeIp !== undefined && ip instanceof ipaddr.IPv4 && ip.match(fakeIpPool)) {
    if (!allowFakeIp) throw new NetworkError('Reserved address blocked')
    return { address, family } as const
  }
  const internet = range === 'unicast' && (ip instanceof ipaddr.IPv4 || ip.match(globalIPv6))
  const local = range === 'private' || range === 'uniqueLocal' || range === 'loopback'
  if (local && !allowPrivate) throw new NetworkError('Local destination not allowed')
  // Keep distinct special ranges (link-local, metadata, multicast, translation, etc.)
  // out of the opt-in. Fake-IP pools such as 198.18.0.0/15 classify as reserved.
  const reserved = range === 'reserved' || range === 'benchmarking'
  if (reserved && !allowReserved) throw new NetworkError('Reserved address blocked')
  if (!internet && !local && !reserved) throw new NetworkError('Destination not permitted')
  return { address, family } as const
}

export function createResolver(
  allowedHosts: string[],
  reservedHost?: string | string[],
  channel?: { host: string; policy: ChannelNetwork },
): Network['resolve'] {
  const reservedTargets = new Set(
    (Array.isArray(reservedHost) ? reservedHost : reservedHost ? [reservedHost] : [])
      .map(hostname)
      .filter(Boolean),
  )
  const localHosts = new Set(allowedHosts.map((host) => hostname(host.trim())).filter(Boolean))
  return async (value, signal) => {
    const host = hostname(value)
    if (!host || metadataNames.has(host)) throw new NetworkError('Destination not permitted')
    const grant = host === channel?.host ? channel.policy : undefined
    const allowPrivate = localHosts.has(host) || !!grant?.allowPrivate
    const allowReserved = reservedTargets.has(host) || !!grant?.allowReserved
    const allowFakeIp = grant ? !!grant.allowFakeIp : undefined
    const family = isIP(host)
    if (family) return approve(host, family, allowPrivate, allowReserved, allowFakeIp)

    // getaddrinfo cannot be cancelled. Stop waiting immediately and never use a late answer.
    let cancel!: () => void
    const cancelled = new Promise<never>((_, reject) => {
      cancel = () => reject()
    })
    signal.addEventListener('abort', cancel, { once: true })
    try {
      const answers = await Promise.race([lookup(host, { all: true, order: 'verbatim' }), cancelled])
      if (!answers.length) throw new NetworkError('No address available')
      const checked = answers.map(({ address, family }) =>
        approve(address, family, allowPrivate, allowReserved, allowFakeIp),
      )
      return checked[0]
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  }
}
