import { defineNotifier } from '@pulse/sdk'
import { z } from 'zod'
import { robotUrl } from '../notifier-common/config'
import { content, delivery, limit } from '../notifier-common/delivery'
import { post, rejected } from '../notifier-common/http'

const schema = z.strictObject({
  url: z
    .string()
    .max(2048)
    .regex(
      /^https:\/\/(?:(?:canary|ptb)\.)?discord(?:app)?\.com\/api\/(?:v\d{1,2}\/)?webhooks\/[1-9]\d{0,19}\/[A-Za-z0-9._-]{8,256}(?:\?thread_id=[1-9]\d{0,19})?$/,
    ),
})

export const discord = defineNotifier({
  id: 'discord',
  networkTarget: { type: 'url', field: 'url' },
  name: 'Discord',
  capabilities: ['text', 'markdown'],
  fields: [robotUrl],
  ...delivery(schema, async (config, input) => {
    const url = new URL(config.url)
    // Without wait=true, Discord can acknowledge unsaved messages.
    url.searchParams.set('wait', 'true')
    const text = content(input.message)
    limit(text, 2000, 'characters')
    const result = await post(input, url.href, { content: text, allowed_mentions: { parse: [] } })
    if (typeof result.id !== 'string' || !/^[1-9]\d{0,19}$/.test(result.id) || result.code !== undefined)
      rejected(result.code)
  }),
})
