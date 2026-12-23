import { defineNotifier } from '@pulse/sdk'
import { z } from 'zod'
import { field, serverField, serverUrl } from '../notifier-common/config'
import { delivery } from '../notifier-common/delivery'
import { checkCode, post } from '../notifier-common/http'

const defaultServer = 'https://api.day.app'
const schema = z.strictObject({
  server: serverUrl.default(defaultServer),
  deviceKey: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
})

export const bark = defineNotifier({
  id: 'bark',
  networkTarget: { type: 'url', field: 'server' },
  name: 'Bark',
  capabilities: ['text'],
  fields: [serverField(defaultServer), field('deviceKey', 'Device key', '设备密钥', { type: 'secret' })],
  ...delivery(schema, async ({ server, deviceKey }, input) => {
    const { title, body } = input.message
    const result = await post(input, server + '/push', { device_key: deviceKey, title, body })
    checkCode(result.code, 200)
  }),
})
