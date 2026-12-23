import { defineNotifier } from '@pulse/sdk'
import { z } from 'zod'
import { field, httpUrl, optionalToken, robotUrl } from '../notifier-common/config'
import { delivery } from '../notifier-common/delivery'
import { bearer, post, rejected } from '../notifier-common/http'

const schema = z.strictObject({ url: httpUrl, token: optionalToken })

export const webhook = defineNotifier({
  id: 'webhook',
  networkTarget: { type: 'url', field: 'url' },
  name: 'Webhook',
  capabilities: ['text', 'markdown'],
  fields: [robotUrl, field('token', 'Bearer token', 'Bearer 令牌', { type: 'secret', required: false })],
  ...delivery(schema, async ({ url, token }, input) => {
    const { title, body, format, severity, idempotencyKey } = input.message
    const receipt = await post(
      input,
      url,
      { title, body, format, severity, idempotencyKey },
      {
        headers: bearer(token),
        allowPlainResponse: true,
      },
    )
    if (receipt.ok === false || receipt.success === false) rejected(receipt.code)
  }),
})
