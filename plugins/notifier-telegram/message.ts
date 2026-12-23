import type { NotificationLanguage } from '@pulse/types'

export const telegramLimit = 4096

export function telegramBody(
  { title, body }: { title: string; body: string },
  group: string,
  language?: NotificationLanguage,
) {
  const line = (language === 'zh' ? '分组 · ' : 'Group · ') + group
  if (!body) return line
  // A previously valid custom message can be just under Telegram's limit.
  // Preserve the title and group, and mark any shortened body explicitly.
  const prefix = line + '\n'
  if (title.length + 1 + prefix.length + body.length <= telegramLimit) return prefix + body
  const room = telegramLimit - (title ? Array.from(title).length + 1 : 0)
  const text = Array.from(body)
  const available = room - Array.from(prefix).length
  if (text.length <= room && text.length > available)
    return prefix + text.slice(0, available - 1).join('') + '…'
  return prefix + body
}
