import { once } from 'node:events'
import { createServer } from 'node:net'
import { expect, it, vi } from 'vitest'
import { createRuntime, registryPlugin } from '../../packages/core/src'
import { createNetwork } from '../../packages/server/src/network'
import { monitorPlugins } from '../../plugins/monitor-providers'
import { listen } from './fixtures'
import { input, provider } from './monitors'

const network = createNetwork(['127.0.0.1'])

it.each(['tls', 'websocket'])('closes a stalled %s handshake on cancellation', async (id) => {
  const server = createServer((socket) => socket.resume())
  const port = await listen(server)
  const controller = new AbortController()
  const config = id === 'tls' ? { host: '127.0.0.1', port } : { url: `ws://127.0.0.1:${port}/` }
  const connected = once(server, 'connection')
  const pending = provider(id).check(input(config, { signal: controller.signal, network }))
  const [socket] = await connected
  const closed = once(socket, 'close')
  controller.abort(new Error('private reason'))
  await expect(pending).resolves.toMatchObject({ ok: false, message: expect.stringMatching(/cancel/i) })
  await closed
})

it('unregisters a disabled monitor and releases its pending network work with the Cordis fiber', async () => {
  const runtime = createRuntime(vi.fn())
  try {
    await runtime.install(registryPlugin)
    for (const plugin of monitorPlugins) await runtime.install(plugin)
    const monitors = runtime.ctx.get('providers')!.monitors
    expect(monitors.size).toBe(monitorPlugins.length)
    const server = createServer((socket) => socket.resume())
    const port = await listen(server)
    const connected = once(server, 'connection')
    const check = monitors
      .get('websocket')!
      .check(input({ url: `ws://127.0.0.1:${port}/` }, { network }))
    const [socket] = await connected
    const closed = once(socket, 'close')
    await runtime.configure('monitor-websocket', { enabled: false })
    await expect(check).resolves.toMatchObject({ ok: false })
    await closed
    expect(monitors.has('websocket')).toBe(false)
    expect(monitors.size).toBe(monitorPlugins.length - 1)
    await runtime.configure('monitor-websocket', { enabled: true })
    expect(monitors.size).toBe(monitorPlugins.length)
  } finally {
    await runtime.stop()
  }
})

it('refuses inconsistent address pins without letting socket libraries perform another lookup', async () => {
  const connections = vi.fn()
  const server = createServer((socket) => {
    connections()
    socket.destroy()
  })
  const port = await listen(server)
  const inconsistent = {
    ...network,
    resolve: async () => ({ address: '127.0.0.1', family: 6 as const }),
  }
  for (const [id, config] of [
    ['ping', { host: 'fixture.test' }],
    ['dns', { host: 'fixture.test' }],
    ['tcp', { host: 'fixture.test', port }],
    ['tls', { host: 'fixture.test', port }],
    ['websocket', { url: `ws://fixture.test:${port}/` }],
  ] as const) {
    const result = await provider(id).check(input(config, { network: inconsistent }))
    expect(result.ok).toBe(false)
  }
  expect(connections).not.toHaveBeenCalled()
})
