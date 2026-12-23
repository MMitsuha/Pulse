import { defineNotifier } from '@pulse/sdk'
import { z } from 'zod'
import { field } from '../notifier-common/config'
import { content, delivery, limit } from '../notifier-common/delivery'
import { post, rejected } from '../notifier-common/http'
import { telegramLimit } from './message'

const schema = z.strictObject({
  token: z.string().regex(/^[1-9]\d{0,15}:[A-Za-z0-9_-]{20,128}$/),
  chatId: z
    .string()
    .refine(
      (value) =>
        /^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(value) ||
        (/^-?[1-9]\d{0,15}$/.test(value) && Math.abs(Number(value)) < 2 ** 52),
    ),
})
const sentMessage = z.object({ message_id: z.number().int().min(0) })

export const telegram = defineNotifier({
  id: 'telegram',
  networkTarget: { type: 'origin', origin: 'https://api.telegram.org' },
  name: 'Telegram',
  capabilities: ['text'],
  fields: [
    field('token', 'Bot token', '机器人令牌', { type: 'secret' }),
    field('chatId', 'Chat ID or @channel', '聊天 ID 或 @频道名', {
      description: { en: 'Include the minus sign for groups.', zh: '群组 ID 请保留负号。' },
    }),
  ],
  ...delivery(schema, async ({ token, chatId }, input) => {
    const text = content(input.message)
    limit(text, telegramLimit, 'characters')
    const result = await post(input, 'https://api.telegram.org/bot' + token + '/sendMessage', {
      chat_id: chatId,
      text,
      link_preview_options: { is_disabled: true },
    })
    if (
      result.ok !== true ||
      result.error_code !== undefined ||
      !sentMessage.safeParse(result.result).success
    )
      rejected(result.error_code)
  }),
})
