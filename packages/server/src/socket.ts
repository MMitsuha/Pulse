import type { Server, IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import { WebSocketServer, WebSocket } from 'ws'
import type { Duplex } from 'node:stream'
import type { Principal } from '@pulse/sdk'

export function originMatches(req: IncomingMessage, publicOrigin?: string) {
  const { origin, host } = req.headers
  if (!origin) return true
  if (publicOrigin) {
    if (!publicOrigin.includes(',')) return origin === publicOrigin
    return (
      publicOrigin.split(',').includes(origin) &&
      (origin === 'https://' + host || origin === 'http://' + host)
    )
  }
  return origin === 'http://' + host || origin === 'https://' + host
}
export function attachSocket(ctx: Context, server: Server, publicOrigin?: string) {
  const { auth, bus } = ctx
  const ws = new WebSocketServer({ noServer: true, maxPayload: 1024, perMessageDeflate: false })
  const sessions = new Map<WebSocket, { user: Principal; cookie: string | undefined; alive: boolean }>()
  function upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const deny = () => {
      socket.destroy()
    }
    socket.on('error', deny)
    if (req.url !== '/api/live' || !originMatches(req, publicOrigin)) return deny()
    const cookie = req.headers.cookie
    void auth
      .authenticate(cookie)
      .then((user) => {
        if (
          !user ||
          !user.sessionId ||
          !auth.allowed(user, 'read') ||
          ctx.fiber.signal.aborted ||
          socket.destroyed
        )
          return deny()
        ws.handleUpgrade(req, socket, head, (client) => {
          const entry = { user, cookie, alive: true }
          sessions.set(client, entry)
          client.on('pong', () => {
            entry.alive = true
          })
          client.on('close', () => sessions.delete(client))
          client.on('error', () => client.terminate())
          client.on('message', () => client.close(1008))
          client.send(JSON.stringify({ type: 'ready' }))
        })
      })
      .catch(deny)
  }
  server.on('upgrade', upgrade)
  bus.on('changed', (topic, id) => {
    const data = JSON.stringify({ type: 'invalidate', topic, id })
    for (const [client, { user }] of sessions) {
      if (topic === 'settings' && user.role !== 'admin') continue
      if (client.bufferedAmount > 65536) client.terminate()
      else if (client.readyState === WebSocket.OPEN)
        client.send(
          topic === 'plugins' && user.role !== 'admin'
            ? JSON.stringify({ type: 'invalidate', topic: 'extensions' })
            : data,
        )
    }
  })
  bus.on('revoked', (id, sessionId) => {
    for (const [client, { user }] of sessions) {
      if (user.id === id && (!sessionId || sessionId === user.sessionId)) client.close(1008)
    }
  })
  ctx.effect(() => {
    const timer = setInterval(() => {
      for (const [client, entry] of sessions) {
        if (!entry.alive) {
          client.terminate()
          continue
        }
        entry.alive = false
        if (client.readyState === WebSocket.OPEN) client.ping()
        void auth
          .authenticate(entry.cookie)
          .then((user) => {
            if (!user || user.role !== entry.user.role) client.close(1008)
          })
          .catch(() => client.terminate())
      }
    }, 25000)
    return () => {
      clearInterval(timer)
      server.off('upgrade', upgrade)
      for (const client of sessions.keys()) client.terminate()
      ws.close()
    }
  })
}
