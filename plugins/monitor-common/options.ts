import { validateHeaderName, validateHeaderValue } from 'node:http'
import { Problem, type Field } from '@pulse/sdk'
import { hostName } from './endpoint'

export function urlField(websocket = false): Field {
  const schemes = websocket ? 'ws://, wss://' : 'http://, https://'
  return {
    key: 'url',
    target: 'url',
    destination: true,
    placeholder: websocket ? 'wss://example.com/socket' : 'https://example.com/health',
    type: 'secret',
    required: true,
    secret: true,
    label: { en: 'Endpoint URL', zh: '目标 URL' },
    description: {
      en: websocket ? `${schemes} · No redirects` : schemes,
      zh: websocket ? `${schemes} · 不跟随重定向` : schemes,
    },
  }
}

export function endpoint(value: unknown, websocket = false) {
  const raw = String(value).trim()
  const protocols = websocket ? ['ws:', 'wss:'] : ['http:', 'https:']
  if (
    !/^[a-z]+:\/\/[^/?#]/i.test(raw) ||
    /[\p{Cc}\s\\#]/u.test(raw) ||
    raw.length > 8192 ||
    !URL.canParse(raw)
  ) {
    throw new Problem(400, 'invalid_field', 'url')
  }
  const url = new URL(raw)
  if (
    !protocols.includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port === '0' ||
    url.href.length > 8192
  ) {
    throw new Problem(400, 'invalid_field', 'url')
  }
  hostName(url.hostname)
  return url.href
}

const controlledHeaders = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'expect',
  'te',
  'trailer',
  'proxy-connection',
  'proxy-authorization',
])

export function requestHeaders(value: unknown) {
  if (value === undefined) return {}
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Problem(400, 'invalid_field', 'headers')
  const result: Record<string, string> = Object.create(null)
  let size = 0
  for (const [key, item] of Object.entries(value)) {
    const name = key.toLowerCase()
    if (typeof item !== 'string' || controlledHeaders.has(name) || Object.hasOwn(result, name)) {
      throw new Problem(400, 'invalid_field', 'headers')
    }
    try {
      validateHeaderName(key)
      validateHeaderValue(key, item)
    } catch {
      throw new Problem(400, 'invalid_field', 'headers')
    }
    size += key.length + item.length + 4
    if (size > 16_384) throw new Problem(400, 'invalid_field', 'headers')
    result[name] = item
  }
  return result
}
