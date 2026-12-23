import { createHmac } from 'node:crypto'
import { defineNotifier } from '@pulse/sdk'
import { z } from 'zod'
import { optionalToken, robotUrl, signingKey } from '../notifier-common/config'
import { content, delivery } from '../notifier-common/delivery'
import { checkCode, post } from '../notifier-common/http'

const schema = z.strictObject({
  url: z
    .string()
    .regex(
      /^https:\/\/open\.(?:feishu\.cn|larksuite\.com)\/open-apis\/bot\/v2\/hook\/[A-Za-z0-9_-]{8,256}$/,
    ),
  secret: optionalToken,
})

export const feishu = defineNotifier({
  id: 'feishu',
  networkTarget: { type: 'url', field: 'url' },
  name: 'Feishu / 飞书',
  capabilities: ['text'],
  fields: [robotUrl, signingKey],
  ...delivery(schema, async ({ url, secret }, input) => {
    const timestamp = String(Math.floor(Date.now() / 1000))
    // Feishu uses the timestamp and secret together as the HMAC key, with an empty body.
    const signature = secret && {
      timestamp,
      sign: createHmac('sha256', timestamp + '\n' + secret).digest('base64'),
    }
    const result = await post(
      input,
      url,
      {
        msg_type: 'text',
        content: { text: content(input.message) },
        ...signature,
      },
      { maxBodyBytes: 20 * 1024 },
    )
    if (result.code !== undefined) checkCode(result.code)
    if (result.code === undefined || result.StatusCode !== undefined) checkCode(result.StatusCode)
  }),
})
