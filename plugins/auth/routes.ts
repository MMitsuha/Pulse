import { randomUUID, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { accountSchema, allows, tokenSchema, type User, type TokenSummary } from '@pulse/types'
import { definePlugin, Problem } from '@pulse/sdk'
import { audit, secret, digest, verifyPassword, hashPassword } from '@pulse/server'
import { LoginLimiter } from './rate'

export const identityPlugin = (setupCode?: string) =>
  definePlugin({
    id: 'identity',
    name: 'Users & access',
    version: '1.0.0',
    kind: 'service',
    protected: true,
    inject: ['db', 'api', 'auth', 'bus'],
    fields: [],
    apply(ctx) {
      const { db, api, auth, bus } = ctx
      const limiter = new LoginLimiter()
      const member = (user: User) => ({ id: user.id, username: user.username, role: user.role })
      api.route(ctx, 'GET', '/session', 'public', async ({ user }) => ({
        setup: !(await auth.initialized()),
        requiresSetupCode: !!setupCode,
        user: user && !user.scopes ? member(user) : null,
      }))
      api.route(ctx, 'POST', '/setup', 'public', async ({ ip, body, setSession }) => {
        limiter.attempt(ip)
        if (await auth.initialized()) throw new Problem(409, 'already_initialized')
        const input = accountSchema.extend({ code: z.string().max(256).optional() }).parse(body)
        if (
          setupCode &&
          !timingSafeEqual(Buffer.from(digest(input.code ?? '')), Buffer.from(digest(setupCode)))
        )
          throw new Problem(403, 'invalid_setup_code')
        const id = randomUUID(),
          hash = await hashPassword(input.password)
        await db.tx(async (q) => {
          const inserted = await q.run(
            'INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO NOTHING',
            ['initialized', '1'],
          )
          if (!inserted) throw new Problem(409, 'already_initialized')
          await q.run('INSERT INTO users(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?)', [
            id,
            input.username,
            hash,
            'admin',
            Date.now(),
          ])
          await audit(q, input.username, 'setup', id)
        })
        limiter.reset(ip)
        setSession(await auth.session(id))
        return { id, username: input.username, role: 'admin' }
      })
      api.route(ctx, 'POST', '/login', 'public', async ({ ip, body, setSession }) => {
        limiter.attempt(ip)
        const input = accountSchema.extend({ password: z.string().max(256) }).parse(body)
        const user = await db.one<User & { password_hash: string }>(
          'SELECT id,username,role,password_hash FROM users WHERE username=?',
          [input.username],
        )
        if (!(await verifyPassword(input.password, user?.password_hash)) || !user) {
          await audit(db, 'anonymous', 'login_denied', '')
          throw new Problem(401, 'login_failed')
        }
        limiter.reset(ip)
        setSession(await auth.session(user.id))
        await audit(db, user.username, 'login', user.id)
        return member(user)
      })
      api.route(ctx, 'POST', '/logout', 'account', async ({ user, setSession }) => {
        await db.run('DELETE FROM sessions WHERE id=?', [user!.sessionId!])
        setSession(null)
        bus.emit('revoked', user!.id, user!.sessionId)
      })
      api.route(ctx, 'PUT', '/password', 'account', async ({ user, body, ip, setSession }) => {
        limiter.attempt(ip)
        const { current, password } = z
          .object({ current: z.string().max(256), password: accountSchema.shape.password })
          .parse(body)
        const hash = (
          await db.one<{ password_hash: string }>('SELECT password_hash FROM users WHERE id=?', [
            user!.id,
          ])
        )?.password_hash
        if (!(await verifyPassword(current, hash))) throw new Problem(403, 'login_failed')
        const next = await hashPassword(password)
        await db.tx(async (q) => {
          if (
            !(await q.run('UPDATE users SET password_hash=? WHERE id=? AND password_hash=?', [
              next,
              user!.id,
              hash!,
            ]))
          )
            throw new Problem(409, 'conflict')
          await q.run('DELETE FROM sessions WHERE user_id=?', [user!.id])
          await q.run('DELETE FROM api_tokens WHERE user_id=?', [user!.id])
        })
        limiter.reset(ip)
        bus.emit('revoked', user!.id)
        setSession(await auth.session(user!.id))
      })
      api.route(ctx, 'GET', '/users', 'admin', () =>
        db.all<User>('SELECT id,username,role FROM users ORDER BY created_at'),
      )
      api.route(ctx, 'POST', '/users', 'admin', async ({ body }) => {
        const { username, role, password } = accountSchema
          .extend({ role: z.enum(['admin', 'operator', 'viewer']) })
          .parse(body)
        const id = randomUUID()
        if (
          !(await db.run(
            'INSERT INTO users(id,username,password_hash,role,created_at) VALUES(?,?,?,?,?) ON CONFLICT(username) DO NOTHING',
            [id, username, await hashPassword(password), role, Date.now()],
          ))
        )
          throw new Problem(409, 'username_taken')
        bus.emit('changed', 'settings')
        return { id, username, role }
      })
      api.route(ctx, 'DELETE', '/users/:id', 'admin', async ({ user, params }) => {
        if (user!.id === params.id) throw new Problem(409, 'cannot_remove_self')
        if (!(await db.run('DELETE FROM users WHERE id=?', [params.id])))
          throw new Problem(404, 'not_found')
        bus.emit('revoked', params.id)
        bus.emit('changed', 'settings')
      })
      api.route(ctx, 'GET', '/tokens', 'account', async ({ user }) => {
        const list = await db.all<{
          id: string
          name: string
          scopes: string
          expires_at: number
          created_at: number
        }>(
          'SELECT id,name,scopes,expires_at,created_at FROM api_tokens WHERE user_id=? ORDER BY created_at DESC',
          [user!.id],
        )
        return list.map<TokenSummary>((r) => ({
          id: r.id,
          name: r.name,
          scopes: JSON.parse(r.scopes),
          expiresAt: r.expires_at,
          createdAt: r.created_at,
        }))
      })
      api.route(ctx, 'POST', '/tokens', 'account', async ({ user, body }) => {
        const { name, scopes, days } = tokenSchema.parse(body)
        if (scopes.some((scope) => !allows(user!.role, scope))) throw new Problem(403, 'forbidden')
        const value = 'pulse_' + secret(),
          id = randomUUID(),
          createdAt = Date.now(),
          expiresAt = createdAt + days * 86400000
        await db.run(
          'INSERT INTO api_tokens(id,user_id,token_hash,name,scopes,created_at,expires_at) VALUES(?,?,?,?,?,?,?)',
          [
            id,
            user!.id,
            digest(value),
            name,
            JSON.stringify([...new Set(scopes)]),
            createdAt,
            expiresAt,
          ],
        )
        return { id, value, expiresAt }
      })
      api.route(ctx, 'DELETE', '/tokens/:id', 'account', async ({ user, params }) => {
        if (!(await db.run('DELETE FROM api_tokens WHERE id=? AND user_id=?', [params.id, user!.id])))
          throw new Problem(404, 'not_found')
      })
      api.route(ctx, 'GET', '/audit', 'admin', () =>
        db.all('SELECT * FROM audit_log ORDER BY at DESC LIMIT 200'),
      )
    },
  })
