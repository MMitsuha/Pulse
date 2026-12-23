import type { Config, SendInput } from '@pulse/sdk'
import { DeliveryError } from './delivery'

export function bearer(token?: string): Record<string, string> {
  return token ? { Authorization: 'Bearer ' + token } : {}
}

export async function post(
  { network, signal, message }: SendInput,
  url: string,
  payload: Config,
  options: {
    headers?: Record<string, string>
    allowPlainResponse?: boolean
    maxBodyBytes?: number
  } = {},
): Promise<Config> {
  const body = JSON.stringify(payload)
  if (options.maxBodyBytes && Buffer.byteLength(body) > options.maxBodyBytes) {
    throw new DeliveryError('Message exceeds the request size limit')
  }
  const response = await network.request(url, {
    method: 'POST',
    signal,
    maxBytes: 64 * 1024,
    body,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Idempotency-Key': message.idempotencyKey,
      ...options.headers,
    },
  })
  if (response.status < 200 || response.status >= 300) {
    throw new DeliveryError('Notification request failed (HTTP ' + response.status + ')')
  }
  let data: unknown
  try {
    data = JSON.parse(response.body.replace(/^\uFEFF/, ''))
  } catch {
    // A generic webhook may return plain text or no content.
  }
  if (data && typeof data === 'object' && !Array.isArray(data)) return data as Config
  if (options.allowPlainResponse) return {}
  throw new DeliveryError('Invalid response from notification provider')
}

export function rejected(code?: unknown): never {
  const suffix = typeof code === 'number' && Number.isSafeInteger(code) ? ' (code ' + code + ')' : ''
  throw new DeliveryError('Notification rejected by provider' + suffix)
}

export function checkCode(code: unknown, expected = 0) {
  if (typeof code !== 'number') throw new DeliveryError('Invalid response from notification provider')
  if (code !== expected) rejected(code)
}
