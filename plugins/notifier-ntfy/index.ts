import { createHash } from 'node:crypto'
import { defineNotifier } from '@pulse/sdk'
import { z } from 'zod'
import { field, optionalToken, serverField, serverUrl } from '../notifier-common/config'
import { delivery, limit } from '../notifier-common/delivery'
import { bearer, post, rejected } from '../notifier-common/http'

const defaultServer = 'https://ntfy.sh'
const schema = z.strictObject({
  server: serverUrl.default(defaultServer),
  topic: z.string().regex(/^[-_A-Za-z0-9]{1,64}$/),
  token: optionalToken,
  priority: z.number().int().min(1).max(5).default(3),
})

export const ntfy = defineNotifier({
  id: 'ntfy',
  networkTarget: { type: 'url', field: 'server' },
  name: 'ntfy',
  capabilities: ['text', 'markdown'],
  fields: [
    serverField(defaultServer),
    field('topic', 'Topic', '主题', {
      type: 'secret',
      description: {
        en: 'Use an unguessable name or configure access control.',
        zh: '请设置难以猜测的主题名或启用访问控制。',
      },
    }),
    field('token', 'Access token', '访问令牌', { type: 'secret', required: false }),
    field('priority', 'Priority', '优先级', {
      type: 'number',
      integer: true,
      default: 3,
      min: 1,
      max: 5,
    }),
  ],
  ...delivery(schema, async ({ server, topic, token, priority }, input) => {
    const { title, body, format, idempotencyKey } = input.message
    const message = body || title
    limit(message, 4096)
    const result = await post(
      input,
      server + '/',
      {
        topic,
        title,
        message,
        priority,
        markdown: format === 'markdown',
        sequence_id: createHash('sha256').update(idempotencyKey).digest('hex'),
      },
      { headers: bearer(token) },
    )
    if (
      typeof result.id !== 'string' ||
      !result.id.trim() ||
      result.event !== 'message' ||
      result.topic !== topic ||
      result.error ||
      result.code
    )
      rejected(result.code)
  }),
})
