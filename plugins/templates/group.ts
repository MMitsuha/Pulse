import type { NotificationLanguage, NotificationTemplate } from '@pulse/types'

export function groupLabel(group: string | undefined, language?: NotificationLanguage) {
  const name = group?.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]+/gu, ' ').trim()
  return name || (language === 'zh' ? '未分组' : 'Ungrouped')
}

export function placesGroup(template: Pick<NotificationTemplate, 'title' | 'body'>) {
  const variable = /\{\{\s*monitor\.group\s*\}\}/
  return variable.test(template.title) || variable.test(template.body)
}
