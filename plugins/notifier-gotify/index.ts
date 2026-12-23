import { defineNotifier } from '@pulse/sdk'
import { z } from 'zod'
import { field, serverField, serverUrl, token } from '../notifier-common/config'
import { delivery } from '../notifier-common/delivery'
import { post, rejected } from '../notifier-common/http'

const schema = z.strictObject({
  server: serverUrl,
  token,
  priority: z.number().int().min(0).max(10).default(5),
})

export const gotify = defineNotifier({
  id: 'gotify',
  networkTarget: { type: 'url', field: 'server' },
  name: 'Gotify',
  capabilities: ['text', 'markdown'],
  fields: [
    serverField(),
    field('token', 'Application token', '应用令牌', { type: 'secret' }),
    field('priority', 'Priority', '优先级', {
      type: 'number',
      integer: true,
      default: 5,
      min: 0,
      max: 10,
    }),
  ],
  ...delivery(schema, async ({ server, token, priority }, input) => {
    const { title, body, format } = input.message
    const result = await post(
      input,
      server + '/message',
      {
        title,
        message: body || title,
        priority,
        extras: {
          'client::display': { contentType: format === 'markdown' ? 'text/markdown' : 'text/plain' },
        },
      },
      { headers: { 'X-Gotify-Key': token } },
    )
    if (
      typeof result.id !== 'number' ||
      !Number.isInteger(result.id) ||
      result.id < 1 ||
      result.error ||
      result.errorCode
    )
      rejected(result.errorCode)
  }),
})
