import { isIP } from 'node:net'
import type { Field } from '@pulse/sdk'
import { z } from 'zod'

export function field(
  key: string,
  en: string,
  zh: string,
  options: Omit<Partial<Field>, 'key' | 'label' | 'secret'> = {},
): Field {
  return {
    key,
    destination: ['host', 'server', 'url', 'port'].includes(key),
    label: { en, zh },
    type: 'text',
    required: options.default === undefined,
    ...options,
    ...(options.type === 'secret' && { secret: true }),
  }
}

export const robotUrl = field('url', 'Webhook URL', 'Webhook 地址', { type: 'secret' })
export const signingKey = field('secret', 'Signing secret', '签名密钥', {
  type: 'secret',
  required: false,
  description: {
    en: 'Only needed if signature verification is enabled.',
    zh: '仅在机器人启用签名校验时填写。',
  },
})

export function serverField(defaultUrl?: string) {
  return field('server', 'Server base URL', '服务基础地址', {
    default: defaultUrl,
    description: {
      en: 'Prefer HTTPS. Omit query parameters and credentials.',
      zh: '建议使用 HTTPS。请勿填写查询参数或凭据。',
    },
  })
}

// Omitted optional credentials can also arrive as empty form inputs.
export function optional(value: z.ZodString) {
  return value
    .optional()
    .or(z.literal(''))
    .transform((s) => s || undefined)
}
export const token = z.string().regex(/^[!-~]{1,1024}$/)
export const optionalToken = optional(token)

const dnsName = z.hostname()
export function validHost(value: string) {
  return (
    !value.includes('%') &&
    (!!isIP(value) || (!/^[0-9.]+$/.test(value) && dnsName.safeParse(value).success))
  )
}

export const httpUrl = z
  .string()
  .max(4096)
  .refine((value) => {
    const authority = /^https?:\/\/([^/?#]+)/i.exec(value)?.[1]
    if (!authority || authority.includes('@') || /[\p{Cc}\s\\#]/u.test(value) || !URL.canParse(value))
      return false
    const url = new URL(value)
    const host = url.hostname.startsWith('[') ? url.hostname.slice(1, -1) : url.hostname
    return validHost(host) && url.port !== '0'
  })
export const serverUrl = httpUrl
  .refine((value) => !value.includes('?'))
  .transform((value) => value.replace(/\/+$/, ''))
