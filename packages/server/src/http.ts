import fastify from 'fastify'
import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type { Context } from 'cordis'
import { ZodError } from 'zod'
import { Problem, type Api } from '@pulse/sdk'
import { audit } from './secure'
import { Routes } from './router'
import { attachSocket, originMatches } from './socket'

const assets: Record<string, string> = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.html': 'text/html; charset=utf-8',
}
export function createHttp(ctx: Context, publicOrigin?: string): Api {
  const { auth, db, log } = ctx
  const app = fastify({
    logger: false,
    bodyLimit: 2 * 1024 * 1024,
    requestTimeout: 20000,
    connectionTimeout: 30000,
    forceCloseConnections: 'idle',
  })
  const routes = new Routes()
  let webRoot: string | undefined
  const secure = publicOrigin?.startsWith('https://') ?? false
  app.addHook('onRequest', async (req, reply) => {
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Frame-Options', 'DENY')
      .header('Cache-Control', 'no-store')
      .header(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: https:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      )
    if (!['GET', 'HEAD'].includes(req.method) && !originMatches(req.raw, publicOrigin))
      throw new Problem(403, 'origin_denied')
  })
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof Problem)
      return reply.code(error.status).send({ error: error.code, field: error.field })
    if (error instanceof ZodError)
      return reply.code(400).send({ error: 'invalid_input', field: error.issues[0]?.path.join('.') })
    const code = (error as { statusCode?: number }).statusCode
    if (code && code >= 400 && code < 500) return reply.code(code).send({ error: 'invalid_request' })
    log('error', 'request.failed', { error, method: req.method, requestId: req.id })
    return reply.code(500).send({ error: 'internal_error', requestId: req.id })
  })
  app.get('/healthz', async () => {
    await db.one('SELECT 1')
    return { status: 'ok' }
  })
  app.all('/api/*', async (req, reply) => {
    const url = new URL(req.url, 'http://pulse.local')
    const { route, params } = routes.match(req.method, url.pathname.slice(4))
    const user = await auth.authenticate(req.headers.cookie, req.headers.authorization)
    if (!auth.allowed(user, route.permission))
      throw new Problem(user ? 403 : 401, user ? 'forbidden' : 'unauthorized')
    const write = req.method !== 'GET'
    if (
      write &&
      route.permission !== 'public' &&
      !user?.scopes &&
      req.headers['x-pulse-request'] !== '1'
    )
      throw new Problem(403, 'csrf_required')
    if (
      write &&
      route.permission === 'public' &&
      req.body !== undefined &&
      !req.headers['content-type']?.startsWith('application/json')
    )
      throw new Problem(415, 'json_required')
    if (route.permission === 'admin' && route.path.includes('backup'))
      reply.header('Cache-Control', 'no-store, private')
    const result = await route.handler({
      user,
      telegramSecret:
        route.path === '/telegram/:id'
          ? String(req.headers['x-telegram-bot-api-secret-token'] ?? '')
          : undefined,
      body: req.body,
      params,
      query: url.searchParams,
      ip: req.ip,
      setSession(token) {
        const value =
          'pulse_session=' +
          (token ?? '') +
          '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
          (token ? 604800 : 0) +
          (secure ? '; Secure' : '')
        reply.header('Set-Cookie', value)
      },
    })
    if (write && user && route.permission !== 'public') {
      const path = params.action ? route.path.replace(':action', params.action) : route.path
      if (path === '/monitors/bulk') {
        const { action, ids } = req.body as { action: string; ids: string[] }
        await db.tx(async (q) => {
          for (const id of new Set(ids)) await audit(q, user.username, 'monitor.' + action, id)
        })
      } else {
        const created =
          result && typeof result === 'object' && 'id' in result && typeof result.id === 'string'
            ? result.id
            : ''
        await audit(db, user.username, req.method + ' ' + path, params.id ?? created)
      }
    }
    return result ?? { ok: true }
  })
  app.get('/*', async (req, reply) => {
    if (!webRoot) throw new Problem(404, 'not_found')
    const pathname = new URL(req.url, 'http://pulse.local').pathname
    const asset = pathname.startsWith('/assets/') || pathname === '/favicon.svg'
    if (asset && !/^\/(assets\/)?[a-zA-Z0-9_.-]+$/.test(pathname)) throw new Problem(404, 'not_found')
    const file = asset ? pathname.slice(1) : 'index.html'
    const mime = assets[extname(file)]
    if (!mime) throw new Problem(404, 'not_found')
    try {
      const content = await readFile(join(webRoot, file))
      if (file.startsWith('assets/'))
        reply.header('Cache-Control', 'public, max-age=31536000, immutable')
      return reply.type(mime).send(content)
    } catch {
      throw new Problem(404, 'asset_missing')
    }
  })
  attachSocket(ctx, app.server, publicOrigin)
  ctx.effect(() => async () => {
    await app.close()
  })
  return {
    route: (...args) => routes.register(...args),
    serve(owner, directory) {
      owner.effect(() => {
        webRoot = directory
        return () => {
          webRoot = undefined
        }
      })
    },
    listen(port, host) {
      return app.listen({ port, host })
    },
  }
}
