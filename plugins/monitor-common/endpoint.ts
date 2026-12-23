import { isIP } from 'node:net'
import { domainToASCII } from 'node:url'
import { Problem, type Field, type Network } from '@pulse/sdk'

export const hostField: Field = {
  key: 'host',
  target: 'host',
  type: 'text',
  required: true,
  secret: true,
  label: { en: 'Host', zh: '主机' },
  description: {
    en: 'Hostname or IP, without protocol or port.',
    zh: '域名或 IP，不含协议和端口。',
  },
}

export const portField: Field = {
  key: 'port',
  type: 'number',
  required: true,
  min: 1,
  max: 65535,
  label: { en: 'Port', zh: '端口' },
  description: { en: '1–65535', zh: '1–65535' },
}

export function hostName(value: unknown) {
  const host = String(value).trim()
  if (/[\s%/@?#\\]/.test(host)) throw new Problem(400, 'invalid_field', 'host')
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
  if (isIP(bare) === 6) return bare.toLowerCase()
  if (isIP(host) === 4) return host
  const ascii = domainToASCII(host.replace(/\.$/, ''))
  if (
    !ascii ||
    ascii.length > 253 ||
    isIP(ascii) ||
    ascii.split('.').some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))
  ) {
    throw new Problem(400, 'invalid_field', 'host')
  }
  return ascii
}

export function integer(value: unknown, key: string) {
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new Problem(400, 'invalid_field', key)
  return value
}

/** Socket libraries must receive a literal IP even when a deployment supplies its own network service. */
export async function resolveTarget(network: Network, host: string, signal: AbortSignal) {
  const pin = await network.resolve(host, signal)
  signal.throwIfAborted()
  if (
    (pin.family !== 4 && pin.family !== 6) ||
    isIP(pin.address) !== pin.family ||
    pin.address.includes('%')
  ) {
    throw new Error('Invalid address')
  }
  return pin
}
