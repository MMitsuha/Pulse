import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { definePlugin, type Vault } from '@pulse/sdk'

export function createVault(key: Buffer): Vault {
  if (key.length !== 32) throw new Error('invalid_master_key')
  return {
    seal(value, purpose) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(Buffer.from(purpose))
      const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
      return 'v1.' + Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url')
    },
    open<T>(value: string, purpose: string): T {
      if (!value.startsWith('v1.')) throw new Error('unknown_ciphertext_version')
      const bytes = Buffer.from(value.slice(3), 'base64url')
      const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
      decipher.setAAD(Buffer.from(purpose))
      decipher.setAuthTag(bytes.subarray(12, 28))
      return JSON.parse(
        Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'),
      )
    },
  }
}
async function loadKey(directory: string, encoded?: string) {
  if (encoded) return Buffer.from(encoded, 'base64')
  const path = join(directory, 'master.key')
  try {
    await writeFile(path, randomBytes(32), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  return readFile(path)
}
export const vaultPlugin = (directory: string, key?: string) =>
  definePlugin({
    id: 'vault',
    name: 'Credential vault',
    kind: 'infrastructure',
    version: '1.0.0',
    protected: true,
    inject: ['db'],
    fields: [],
    async apply(ctx) {
      const vault = createVault(await loadKey(directory, key))
      const check = await ctx.db.one<{ value: string }>('SELECT value FROM settings WHERE key=?', [
        'vault-check',
      ])
      if (check) {
        if (vault.open(check.value, 'vault-check') !== 'pulse') throw new Error('master_key_mismatch')
      } else
        await ctx.db.run('INSERT INTO settings(key,value) VALUES(?,?)', [
          'vault-check',
          vault.seal('pulse', 'vault-check'),
        ])
      ctx.provide('vault', vault)
    },
  })
