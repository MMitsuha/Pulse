import { once } from 'node:events'
import { defineMonitor, type Field } from '@pulse/sdk'
import { hostField, hostName, integer, portField, resolveTarget } from '../monitor-common/endpoint'
import { networkCheck, validator } from '../monitor-common/probe'
import { connectTls } from '../monitor-common/connect'

const day = 86_400_000
const fields: Field[] = [
  hostField,
  { ...portField, default: 443 },
  {
    key: 'warningDays',
    type: 'number',
    min: 0,
    max: 3650,
    default: 14,
    label: { en: 'Expiry warning (days)', zh: '到期预警天数' },
    description: {
      en: 'Mark a valid certificate as degraded this many days before expiry. Set 0 to disable warnings.',
      zh: '有效证书进入此剩余天数时标记为降级，设为 0 关闭预警。',
    },
  },
]
const validate = validator(fields, (values) => ({
  host: hostName(values.host),
  port: integer(values.port, 'port'),
  warningDays: integer(values.warningDays, 'warningDays'),
}))

export const tlsPlugin = defineMonitor({
  id: 'tls',
  name: 'TLS / SSL',
  fields,
  validate,
  check: networkCheck(
    validate,
    'TLS handshake or certificate verification failed',
    async ({ config, network, signal, now }) => {
      const { address } = await resolveTarget(network, config.host, signal)
      const socket = connectTls(config.host, address, config.port)
      try {
        await once(socket, 'secureConnect', { signal })
        const certificate = socket.getPeerX509Certificate()
        if (!certificate || !socket.authorized) return { ok: false, message: 'Certificate unavailable' }
        const remaining = certificate.validToDate.getTime() - now
        const certificateDays = Math.floor(remaining / day)
        if (remaining <= 0) return { ok: false, certificateDays, message: 'Certificate expired' }
        const degraded = remaining <= config.warningDays * day
        return {
          ok: true,
          degraded,
          certificateDays,
          message: degraded ? 'Certificate expires soon' : 'Certificate valid',
        }
      } finally {
        socket.destroy()
      }
    },
  ),
})
