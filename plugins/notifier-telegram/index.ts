import { defineNotifier } from '@pulse/sdk'
import { z } from 'zod'
import { field } from '../notifier-common/config'
import { content, delivery, limit } from '../notifier-common/delivery'
import { post, rejected } from '../notifier-common/http'
import { telegramLimit } from './message'

export const telegramSettings = z
  .strictObject({
    mode: z.enum(['new', 'edit', 'both', 'delete', 'replace']).optional(),
    consoleUrl: z
      .string()
      .max(2000)
      .refine(
        (v) => URL.canParse(v) && v.startsWith('https://') && new URL(v).origin === v.replace(/\/$/, ''),
      )
      .optional(),
    bindings: z.record(z.string().regex(/^[1-9]\d{0,15}$/), z.string().uuid()).optional(),
    webhookSecret: z
      .string()
      .regex(/^[A-Za-z0-9_-]{24,128}$/)
      .optional(),
    token: z.string().regex(/^[1-9]\d{0,15}:[A-Za-z0-9_-]{20,128}$/),
    chatId: z
      .string()
      .refine(
        (value) =>
          /^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(value) ||
          (/^-?[1-9]\d{0,15}$/.test(value) && Math.abs(Number(value)) < 2 ** 52),
      ),
  })
  .refine(
    (c) =>
      !c.bindings ||
      !Object.keys(c.bindings).length ||
      !!(c.consoleUrl && c.webhookSecret && !c.chatId.startsWith('@')),
    { path: ['bindings'] },
  )
const sentMessage = z.object({ message_id: z.number().int().min(0) })

export const telegram = defineNotifier({
  id: 'telegram',
  networkTarget: { type: 'origin', origin: 'https://api.telegram.org' },
  name: 'Telegram',
  capabilities: ['text', 'buttons', 'update'],
  fields: [
    field('mode', 'Message updates', '消息更新', {
      type: 'select',
      required: false,
      options: [
        { value: 'new', label: { zh: '每次发送新消息', en: 'Send new messages' } },
        { value: 'edit', label: { zh: '更新原消息', en: 'Edit original' } },
        { value: 'both', label: { zh: '更新原消息并单独发送恢复', en: 'Edit and send recovery' } },
        {
          value: 'delete',
          label: { zh: '恢复时删除原故障消息', en: 'Delete original on recovery' },
        },
        {
          value: 'replace',
          label: { zh: '恢复时删除原故障消息并发送恢复', en: 'Delete original and send recovery' },
        },
      ],
    }),
    field('consoleUrl', 'Console HTTPS origin', '控制台 HTTPS 来源', {
      required: false,
      advanced: true,
      placeholder: 'https://pulse.example.test',
    }),
    field('webhookSecret', 'Webhook secret', 'Webhook 校验密钥', {
      type: 'secret',
      required: false,
      advanced: true,
      description: {
        zh: '随机生成 24–128 位字母数字或 _ -，不可与机器人令牌相同。',
        en: 'Use 24–128 random letters, digits, _ or -.',
      },
    }),
    field('bindings', 'Telegram user ID to Pulse user ID', 'Telegram 用户 ID 对应 Pulse 用户 ID', {
      type: 'json',
      required: false,
      advanced: true,
      description: {
        zh: '使用数字聊天 ID，并在下方核对用户 ID。',
        en: 'Use a numeric chat ID. See the account IDs below.',
      },
      placeholder: '{"123456":"Pulse user UUID"}',
    }),
    field('token', 'Bot token', '机器人令牌', { type: 'secret' }),
    field('chatId', 'Chat ID or @channel', '聊天 ID 或 @频道名', {
      description: { en: 'Include the minus sign for groups.', zh: '群组 ID 请保留负号。' },
    }),
  ],
  ...delivery(telegramSettings, async ({ token, chatId, mode, bindings, consoleUrl }, input) => {
    const text = content(input.message)
    limit(text, telegramLimit, 'characters')
    const meta = input.telegram
    const buttons: { text: string; url?: string; callback_data?: string }[][] = []
    const zh = meta?.language === 'zh'
    if (meta && consoleUrl) {
      buttons.push([
        {
          text: zh ? '查看详情' : 'View monitor',
          url: new URL('/monitors/' + meta.monitorId, consoleUrl).href,
        },
      ])
      if (bindings && Object.keys(bindings).length) {
        const button = (key: string, cn: string, en: string) => ({
          text: zh ? cn : en,
          callback_data: key + ':' + meta.incidentId,
        })
        buttons[0].push(button('status', '实时状态', 'Status'))
        if (!meta.closed)
          buttons.push([
            button('check', '复检', 'Recheck'),
            button('ack', '确认', 'Acknowledge'),
            button('mute', '静默 30 分钟', 'Mute 30 min'),
          ])
        buttons.push([
          button('note', '添加备注', 'Add note'),
          button('upstream', '上游状态', 'Upstreams'),
        ])
      }
    }
    const base = { chat_id: chatId, text, link_preview_options: { is_disabled: true } }
    const url = 'https://api.telegram.org/bot' + token + '/'
    const markup = buttons.length ? { reply_markup: { inline_keyboard: buttons } } : {}
    const stateful = !!mode && mode !== 'new'
    const parseBody = (body: string, status: number) => {
      try {
        return JSON.parse(body) as {
          ok?: boolean
          result?: { message_id?: number } | boolean
          description?: string
          error_code?: number
        }
      } catch {
        rejected(status)
      }
    }
    let undeletable = false
    const removing = (mode === 'delete' || mode === 'replace') && !!meta?.recovered
    if (meta && removing) {
      const ids = meta.messageIds?.length
        ? meta.messageIds
        : meta.messageId != null
          ? [meta.messageId]
          : []
      for (const messageId of ids) {
        const response = await input.network.request(url + 'deleteMessage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
          body: JSON.stringify({ chat_id: chatId, message_id: messageId }),
          signal: input.signal,
          maxBytes: 16384,
        })
        const data = parseBody(response.body, response.status)
        const desc = typeof data.description === 'string' ? data.description : ''
        const gone = response.status === 400 && /message to delete not found/i.test(desc)
        if ((response.status === 200 && data.ok === true) || gone) meta.remove?.(messageId)
        else if (response.status === 400 && /message can't be deleted/i.test(desc)) undeletable = true
        else rejected(data.error_code ?? response.status)
      }
      if (mode === 'delete' && !undeletable) return
    }
    if (meta?.messageId && stateful && (!removing || (mode === 'delete' && undeletable))) {
      const response = await input.network.request(url + 'editMessageText', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ ...base, ...markup, message_id: meta.messageId }),
        signal: input.signal,
        maxBytes: 65536,
      })
      const data = parseBody(response.body, response.status)
      const desc = typeof data.description === 'string' ? data.description : ''
      const success =
        response.status === 200 &&
        data.ok === true &&
        typeof data.result === 'object' &&
        data.result?.message_id === meta.messageId
      const unchanged = response.status === 400 && /message is not modified/i.test(desc)
      if (success || unchanged) {
        meta.record(meta.messageId)
        if (!meta.closed || mode === 'edit' || mode === 'delete') return
      } else if (!(
        response.status === 400 && /message (?:to edit not found|can't be edited)/i.test(desc)
      ))
        rejected(data.error_code ?? response.status)
    }
    const result = await post(input, url + 'sendMessage', { ...base, ...markup })
    if (
      result.ok !== true ||
      result.error_code !== undefined ||
      !sentMessage.safeParse(result.result).success
    )
      rejected(result.error_code)
    if (meta && (buttons.length || stateful)) meta.record(sentMessage.parse(result.result).message_id)
  }),
})
