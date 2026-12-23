import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import type { Logger, Query } from '@pulse/sdk'
import { randomUUID } from 'node:crypto'

export const secret = () => randomBytes(32).toString('base64url')
export const digest = (value: string) => createHash('sha256').update(value).digest('hex')
function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, hash) =>
      error ? reject(error) : resolve(hash),
    ),
  )
}
export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  return [
    'scrypt-v1',
    salt.toString('base64url'),
    (await derive(password, salt)).toString('base64url'),
  ].join('.')
}
export async function verifyPassword(password: string, hash?: string) {
  const [version, salt, encoded] = hash?.split('.') ?? []
  const result = await derive(password, Buffer.from(salt ?? 'MDEyMzQ1Njc4OWFiY2RlZg', 'base64url'))
  const expected = Buffer.from(encoded ?? '', 'base64url')
  return (
    version === 'scrypt-v1' && result.length === expected.length && timingSafeEqual(result, expected)
  )
}

export const logJson: Logger = (level, event, fields = {}) => {
  const record: Record<string, unknown> = { at: new Date().toISOString(), level, event }
  // Keep a small allow-list. Driver errors, stacks, request bodies and destinations can contain credentials.
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'error' && value instanceof Error) {
      record.error = value.constructor.name
      continue
    }
    if (
      [
        'plugin',
        'count',
        'eventName',
        'durationMs',
        'status',
        'method',
        'port',
        'dialect',
        'code',
        'requestId',
      ].includes(key) &&
      (typeof value === 'number' || (typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,96}$/.test(value)))
    )
      record[key] = value
  }
  console.log(JSON.stringify(record))
}
export async function audit(q: Query, actor: string, action: string, resource: string) {
  await q.run('INSERT INTO audit_log (id,actor,action,resource,at) VALUES(?,?,?,?,?)', [
    randomUUID(),
    actor,
    action,
    resource.slice(0, 160),
    Date.now(),
  ])
}
