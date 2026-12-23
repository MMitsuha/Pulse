import { once } from 'node:events'
import { connect } from 'node:net'
import { defineMonitor, type Field } from '@pulse/sdk'
import { hostField, hostName, integer, portField, resolveTarget } from '../monitor-common/endpoint'
import { networkCheck, validator } from '../monitor-common/probe'

const fields: Field[] = [hostField, portField]
const validate = validator(fields, (values) => ({
  host: hostName(values.host),
  port: integer(values.port, 'port'),
}))

export const tcpPlugin = defineMonitor({
  id: 'tcp',
  name: 'TCP',
  fields,
  validate,
  check: networkCheck(validate, 'TCP connection failed', async ({ config, network, signal }) => {
    const { address, family } = await resolveTarget(network, config.host, signal)
    const socket = connect({ host: address, family, port: config.port })
    try {
      await once(socket, 'connect', { signal })
      return { ok: true, message: 'TCP connection established' }
    } finally {
      socket.destroy()
    }
  }),
})
