import { isIP } from 'node:net'
import ipaddr from 'ipaddr.js'
import { defineMonitor, Problem, type Field } from '@pulse/sdk'
import { hostField, hostName, resolveTarget } from '../monitor-common/endpoint'
import { networkCheck, validator } from '../monitor-common/probe'

const fields: Field[] = [
  {
    ...hostField,
    label: { en: 'Domain name', zh: '域名' },
    description: {
      en: 'Uses the system resolver.',
      zh: '使用系统 DNS。',
    },
  },
  {
    key: 'expectedAddress',
    type: 'text',
    secret: true,
    label: { en: 'Expected address', zh: '预期地址' },
    description: {
      en: 'Optionally match the first approved IPv4 or IPv6 address.',
      zh: '可选，匹配通过策略检查后的首个 IPv4 或 IPv6 地址。',
    },
  },
]

const validate = validator(fields, (values) => {
  const host = hostName(values.host)
  if (isIP(host)) throw new Problem(400, 'invalid_field', 'host')
  if (!values.expectedAddress) return { host }
  const expected = String(values.expectedAddress).trim()
  if (!isIP(expected) || expected.includes('%'))
    throw new Problem(400, 'invalid_field', 'expectedAddress')
  return { host, expectedAddress: ipaddr.parse(expected).toString() }
})

export const dnsPlugin = defineMonitor({
  id: 'dns',
  name: 'DNS',
  fields,
  validate,
  check: networkCheck(validate, 'Name resolution failed', async ({ config, network, signal }) => {
    const { address } = await resolveTarget(network, config.host, signal)
    const ok = !config.expectedAddress || ipaddr.parse(address).toString() === config.expectedAddress
    return { ok, message: ok ? 'Name resolved' : 'Unexpected DNS address' }
  }),
})
