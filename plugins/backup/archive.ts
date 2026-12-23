import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'
import { z } from 'zod'
import { Problem } from '@pulse/sdk'

// Leave room for base64url, the envelope and the passphrase inside the HTTP 2 MiB limit.
const maxPayload = 1_500_000
const format = 'pulse-config'
const version = 1
const aad = Buffer.from(format + ':v' + version + ':scrypt:aes-256-gcm')
const passphrase = z
  .string()
  .max(256)
  .refine((value) => value.trim().length >= 12)
const encoded = (bytes: number) => z.string().length(Math.ceil((bytes * 4) / 3))
const archive = z.strictObject({
  format: z.literal(format),
  version: z.literal(version),
  salt: encoded(16),
  iv: encoded(12),
  tag: encoded(16),
  ciphertext: z.string().min(2).max(2_000_000),
})
type Archive = z.infer<typeof archive>
export const exportRequest = z.strictObject({ passphrase })
export const restoreRequest = z.strictObject({
  passphrase,
  backup: archive,
  confirm: z.literal(true),
  authorized: z.literal(true),
})

// Version 1 fixes all KDF costs. Input files never select resource limits.
function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  )
}

export async function encrypt(data: unknown, password: string): Promise<Archive> {
  const plaintext = Buffer.from(JSON.stringify(data))
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  let key: Buffer | undefined
  try {
    if (plaintext.length > maxPayload) throw new Problem(413, 'backup_too_large')
    key = await derive(password, salt)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(aad)
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
    return {
      format,
      version,
      salt: salt.toString('base64url'),
      iv: iv.toString('base64url'),
      tag: cipher.getAuthTag().toString('base64url'),
      ciphertext: ciphertext.toString('base64url'),
    }
  } finally {
    key?.fill(0)
    plaintext.fill(0)
  }
}

function decode(value: string) {
  const bytes = Buffer.from(value, 'base64url')
  if (bytes.toString('base64url') !== value) throw new Problem(400, 'invalid_backup')
  return bytes
}

export async function decrypt(backup: Archive, password: string): Promise<unknown> {
  const salt = decode(backup.salt),
    iv = decode(backup.iv),
    tag = decode(backup.tag)
  const ciphertext = decode(backup.ciphertext)
  const key = await derive(password, salt)
  let plaintext: Buffer | undefined
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 })
    decipher.setAAD(aad)
    decipher.setAuthTag(tag)
    plaintext = decipher.update(ciphertext)
    // GCM produces no final block. Authentication must succeed before parsing any data.
    decipher.final()
    return JSON.parse(plaintext.toString('utf8'))
  } catch {
    throw new Problem(400, 'invalid_backup')
  } finally {
    key.fill(0)
    plaintext?.fill(0)
  }
}
