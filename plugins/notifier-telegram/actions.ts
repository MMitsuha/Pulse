import type { Context } from 'cordis'
import { randomUUID, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { audit, digest, openChannel } from '@pulse/server'
import { incidentNoteSchema, maintenanceAt, type MonitorSettings } from '@pulse/types'
import { Problem, type Config, type Principal, type Query } from '@pulse/sdk'
import { getWindows } from '../monitors/records'
import { note, schedule } from '../incident/store'
import { telegramSettings } from './index'

export function telegramTarget(config: Config) {
  return digest(JSON.stringify([config.token, config.chatId]))
}
const numeric = z.number().int()
const sender = z.object({ id: numeric, is_bot: z.literal(false).optional() })
const chat = z.object({ id: numeric })
const update = z.object({
  update_id: numeric,
  callback_query: z
    .object({
      id: z.string().max(128),
      data: z.string().max(64),
      from: sender,
      message: z.object({ message_id: numeric, chat }),
    })
    .optional(),
  message: z
    .object({
      from: sender,
      chat,
      text: z.string().max(2100),
      reply_to_message: z.object({ message_id: numeric }),
    })
    .optional(),
})
async function channel(q: Query, ctx: Context, id: string) {
  const row = await q.one<{ config: string }>(
    "SELECT config FROM notification_channels WHERE id=? AND enabled=1 AND provider='telegram'",
    [id],
  )
  if (!row || !ctx.providers.notifiers.has('telegram')) throw new Problem(403, 'forbidden')
  const { config, network } = openChannel(ctx.vault, id, row.config)
  return { config: telegramSettings.parse(config), network }
}
export function telegramRoutes(ctx: Context) {
  const { api, db, bus } = ctx
  api.route(ctx, 'POST', '/channels/:id/telegram-webhook', 'admin', async ({ params, body }) => {
    const { enable } = z.strictObject({ enable: z.boolean() }).parse(body)
    const { config, network } = await channel(db, ctx, params.id)
    if (
      enable &&
      (!config.consoleUrl || !config.webhookSecret || !Object.keys(config.bindings ?? {}).length)
    )
      throw new Problem(400, 'telegram_settings')
    const transport = ctx.notifierNetwork(ctx.providers.notifiers.get('telegram')!, config, network)
    const target = enable ? 'setWebhook' : 'deleteWebhook'
    const args = enable
      ? {
          url: new URL('/api/telegram/' + params.id, config.consoleUrl).href,
          secret_token: config.webhookSecret,
          allowed_updates: ['callback_query', 'message'],
        }
      : {}
    const response = await transport.request(
      'https://api.telegram.org/bot' + config.token + '/' + target,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
        maxBytes: 16384,
        signal: AbortSignal.timeout(12000),
      },
    )
    let ok = false
    try {
      ok = response.status === 200 && JSON.parse(response.body).ok === true
    } catch {
      ok = false
    }
    if (!ok) throw new Problem(502, 'telegram_rejected')
    return { enabled: enable }
  })
  api.route(ctx, 'POST', '/telegram/:id', 'public', async ({ params, body, telegramSecret }) => {
    const ignored = { ignored: true }
    const channelId = params.id
    const result = await db.tx(async (q) => {
      const { config } = await channel(q, ctx, channelId)
      if (
        !config.webhookSecret ||
        !telegramSecret ||
        !timingSafeEqual(Buffer.from(digest(config.webhookSecret)), Buffer.from(digest(telegramSecret)))
      )
        throw new Problem(403, 'forbidden')
      const parsed = update.safeParse(body)
      if (!parsed.success) return
      const { callback_query: cb, message, update_id } = parsed.data
      if (!!cb === !!message) return
      const actor = String((cb ?? message)!.from.id)
      const userId = config.bindings?.[actor]
      const room = cb?.message.chat.id ?? message?.chat.id
      if (!userId || String(room) !== config.chatId) return
      const user = await q.one<Principal>('SELECT id,username,role FROM users WHERE id=?', [userId])
      if (!user) return
      const [op, ref] = cb ? cb.data.split(':') : ['reply', undefined]
      const msg = cb?.message.message_id ?? message?.reply_to_message.message_id
      if (!msg || !['ack', 'mute', 'check', 'status', 'note', 'upstream', 'reply'].includes(op)) return
      const permission =
        op === 'check'
          ? 'monitors:write'
          : op === 'status' || op === 'upstream'
            ? 'read'
            : 'incidents:write'
      if (!ctx.auth.allowed(user, permission)) return
      const entry = await q.one<{
        id: string
        monitor_id: string
        provider: string
        status: string
        current: string
        definition: string
        name: string
        failures: number
      }>(
        'SELECT i.id,i.monitor_id,m.provider,i.status,m.status AS current,m.name,m.definition,i.failures FROM telegram_messages t JOIN incidents i ON t.incident_id=i.id JOIN monitors m ON i.monitor_id=m.id WHERE t.channel_id=? AND t.message_id=? AND t.target=?' +
          (db.dialect === 'postgres' ? ' FOR UPDATE OF i' : ''),
        [channelId, msg, telegramTarget(config)],
      )
      if (!entry || (cb && entry.id !== ref)) return
      const id = entry.id,
        now = Date.now()
      const inserted = await q.run(
        'INSERT INTO telegram_updates(channel_id,update_id,at) VALUES(?,?,?) ON CONFLICT(channel_id,update_id) DO NOTHING',
        [channelId, update_id, now],
      )
      if (!inserted) return
      const reply = (text: string) => ({
        answer: cb
          ? {
              method: 'answerCallbackQuery',
              callback_query_id: cb.id,
              text: text.slice(0, 195),
              show_alert: true,
            }
          : { ok: true },
        id,
        op,
      })
      if (op === 'status')
        return reply(entry.name + ' · ' + entry.current + ' · ' + entry.status + ' · ' + entry.failures)
      if (op === 'upstream') {
        const ids = (JSON.parse(entry.definition) as MonitorSettings).dependsOn ?? []
        if (!ids.length) return reply('无直接上游 / No upstreams')
        const rows = await q.all<{ name: string; status: string }>(
          'SELECT name,status FROM monitors WHERE id IN (' + ids.map(() => '?').join(',') + ')',
          ids,
        )
        return reply(rows.map((r) => r.name + ' · ' + r.status).join('\n'))
      }
      if (op === 'note') return reply('回复这条告警 / Reply to the alert with /note <text>')
      if (op === 'reply') {
        const text = message!.text.match(/^\/note(?:@\w+)?\s+([\s\S]+)$/)?.[1]
        const n = incidentNoteSchema.safeParse({ text })
        if (!n.success) return
        await q.run(
          "INSERT INTO incident_history(id,incident_id,at,kind,detail,author) VALUES(?,?,?,'note',?,?)",
          [randomUUID(), id, now, n.data.text, user.username],
        )
      } else if (entry.status === 'resolved') return reply('故障已关闭 / Incident closed')
      else if (op === 'check') {
        if (
          maintenanceAt((await getWindows(q, entry.monitor_id)).get(entry.monitor_id) ?? [], now) ||
          entry.current === 'PAUSED' ||
          !ctx.providers.monitors.has(entry.provider) ||
          !ctx.manager.list().some((p) => p.id === 'scheduler' && p.state === 'ACTIVE')
        )
          return reply('检测暂停 / Checks suspended')
        await q.run('UPDATE monitors SET due_at=? WHERE id=? AND due_at>? AND paused=0', [
          now,
          entry.monitor_id,
          now,
        ])
      } else {
        if (entry.status !== 'open') return reply('已确认 / Already acknowledged')
        if (op === 'ack') {
          await q.run(
            "UPDATE incidents SET status='acknowledged',acknowledged_at=?,acknowledged_by=?,updated_at=? WHERE id=?",
            [now, user.username, now, id],
          )
          await note(q, id, 'acknowledged', now, user.username)
        } else {
          await q.run('UPDATE incidents SET muted_until=? WHERE id=?', [now + 1800000, id])
          await note(q, id, 'muted', now, user.username + ' · 30 min')
        }
        await schedule(q, id, now)
      }
      await audit(q, user.username, 'telegram.' + op, id)
      return reply(
        op === 'mute'
          ? '已静默 30 分钟 / Muted 30 min'
          : op === 'check'
            ? '已安排复检 / Recheck scheduled'
            : '已处理 / Done',
      )
    })
    if (!result) return ignored
    if (result.op === 'check') bus.emit('results')
    if (['mute', 'ack', 'reply'].includes(result.op)) {
      bus.emit('changed', 'incidents', result.id)
      if (result.op !== 'reply') bus.emit('incidents')
    }
    return result.answer
  })
}
