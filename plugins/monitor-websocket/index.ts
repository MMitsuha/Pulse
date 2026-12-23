import { maxCheckTimeoutMs } from '@pulse/types'
import { connect } from 'node:net'
import WebSocket from 'ws'
import { defineMonitor, type Field } from '@pulse/sdk'
import { endpoint, urlField } from '../monitor-common/options'
import { hostName, resolveTarget } from '../monitor-common/endpoint'
import { networkCheck, validator } from '../monitor-common/probe'
import { connectTls } from '../monitor-common/connect'

const fields: Field[] = [urlField(true)]
const validate = validator(fields, (values) => ({ url: endpoint(values.url, true) }))

export const websocketPlugin = defineMonitor({
  id: 'websocket',
  name: 'WebSocket',
  fields,
  validate,
  check: networkCheck(validate, 'WebSocket handshake failed', async ({ config, network, signal }) => {
    const url = new URL(config.url)
    const host = hostName(url.hostname)
    const secure = url.protocol === 'wss:'
    const port = Number(url.port) || (secure ? 443 : 80)
    const { address } = await resolveTarget(network, host, signal)
    const socket = new WebSocket(url, {
      createConnection: () =>
        secure ? connectTls(host, address, port) : connect({ host: address, port }),
      followRedirects: false,
      perMessageDeflate: false,
      maxPayload: 65_536,
      handshakeTimeout: maxCheckTimeoutMs,
    })
    const stop = () => socket.terminate()
    signal.addEventListener('abort', stop, { once: true })
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('open', resolve)
        socket.once('error', reject)
        socket.once('close', () => reject(new Error('WebSocket closed')))
      })
      return { ok: true, code: 101, message: 'WebSocket handshake complete' }
    } finally {
      signal.removeEventListener('abort', stop)
      stop()
    }
  }),
})
