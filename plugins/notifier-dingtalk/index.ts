import { createHmac } from 'node:crypto'
import { defineNotifier } from '@pulse/sdk'
import { z } from 'zod'
import { optionalToken, robotUrl, signingKey } from '../notifier-common/config'
import { content, delivery } from '../notifier-common/delivery'
import { checkCode, post } from '../notifier-common/http'

const schema = z.strictObject({
  url: z
    .string()
    .regex(/^https:\/\/oapi\.dingtalk\.com\/robot\/send\?access_token=[A-Za-z0-9_-]{8,256}$/),
  secret: optionalToken,
})

export const dingtalk = defineNotifier({
  id: 'dingtalk',
  networkTarget: { type: 'url', field: 'url' },
  name: 'DingTalk / 钉钉',
  capabilities: ['text', 'markdown'],
  fields: [robotUrl, signingKey],
  ...delivery(schema, async (config, input) => {
    const url = new URL(config.url)
    if (config.secret) {
      const timestamp = String(Date.now())
      const signature = createHmac('sha256', config.secret)
        .update(timestamp + '\n' + config.secret)
        .digest('base64')
      url.searchParams.set('timestamp', timestamp)
      url.searchParams.set('sign', signature)
    }
    const text = content(input.message)
    const payload =
      input.message.format === 'markdown'
        ? { msgtype: 'markdown', markdown: { title: input.message.title, text } }
        : { msgtype: 'text', text: { content: text } }
    const result = await post(input, url.href, payload)
    checkCode(result.errcode)
  }),
})
