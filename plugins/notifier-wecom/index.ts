import { defineNotifier } from '@pulse/sdk'
import { z } from 'zod'
import { robotUrl } from '../notifier-common/config'
import { content, delivery, limit } from '../notifier-common/delivery'
import { checkCode, post } from '../notifier-common/http'

const schema = z.strictObject({
  url: z
    .string()
    .regex(/^https:\/\/qyapi\.weixin\.qq\.com\/cgi-bin\/webhook\/send\?key=[A-Za-z0-9_-]{8,256}$/),
})

export const wecom = defineNotifier({
  id: 'wecom',
  networkTarget: { type: 'url', field: 'url' },
  name: 'WeCom / 企业微信',
  capabilities: ['text', 'markdown'],
  fields: [robotUrl],
  ...delivery(schema, async ({ url }, input) => {
    const type = input.message.format
    const text = content(input.message)
    limit(text, type === 'markdown' ? 4096 : 2048)
    const result = await post(input, url, { msgtype: type, [type]: { content: text } })
    checkCode(result.errcode)
  }),
})
