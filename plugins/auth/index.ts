import { definePlugin, type Auth, type Principal } from '@pulse/sdk'
import { digest, secret } from '@pulse/server'
import { allows, type User } from '@pulse/types'

export const sessionDuration = 7 * 24 * 3600 * 1000
export const authPlugin = definePlugin({
  id: 'auth',
  name: 'Authentication',
  kind: 'infrastructure',
  protected: true,
  version: '1.0.0',
  inject: ['db'],
  fields: [],
  apply(ctx) {
    const { db } = ctx
    const auth: Auth = {
      async initialized() {
        return !!(await db.one('SELECT id FROM users LIMIT 1'))
      },
      async session(userId) {
        const token = secret()
        await db.tx(async (q) => {
          await q.run('DELETE FROM sessions WHERE expires_at<=?', [Date.now()])
          await q.run('INSERT INTO sessions(id,user_id,expires_at) VALUES(?,?,?)', [
            digest(token),
            userId,
            Date.now() + sessionDuration,
          ])
        })
        return token
      },
      async authenticate(cookie, authorization): Promise<Principal | null> {
        if (authorization !== undefined) {
          const token = authorization.match(/^Bearer (pulse_[\w-]{43})$/)?.[1]
          if (!token) return null
          const row = await db.one<User & { scopes: string }>(
            `SELECT u.id,u.username,u.role,t.scopes FROM api_tokens t
       JOIN users u ON u.id=t.user_id WHERE t.token_hash=? AND t.expires_at>?`,
            [digest(token), Date.now()],
          )
          return row ? { ...row, scopes: JSON.parse(row.scopes) } : null
        }
        const raw = cookie?.match(/(?:^|;\s*)pulse_session=([\w-]{43})(?:;|$)/)?.[1]
        if (!raw) return null
        const id = digest(raw)
        const row = await db.one<User>(
          `SELECT u.id,u.username,u.role FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.id=? AND s.expires_at>?`,
          [id, Date.now()],
        )
        return row ? { ...row, sessionId: id } : null
      },
      allowed(user, permission) {
        if (permission === 'public') return true
        if (!user || !allows(user.role, permission)) return false
        if (user.scopes)
          return permission !== 'account' && permission !== 'admin' && user.scopes.includes(permission)
        return true
      },
    }
    ctx.provide('auth', auth)
  },
})
