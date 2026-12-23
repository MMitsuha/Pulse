import { createServer } from 'node:http'
import { createServer as tcpServer } from 'node:net'
import { WebSocketServer } from 'ws'
import { describe, expect, it, vi } from 'vitest'
import { publicConfig } from '../../packages/sdk/src'
import { createNetwork } from '../../packages/server/src/network'
import { monitorPlugins } from '../../plugins/monitor-providers'
import { listen } from './fixtures'
import { input, provider, registered } from './monitors'

const valid = {
  http: {
    url: 'https://fixture.test/private',
    headers: { Authorization: 'private' },
    method: 'POST',
    body: 'private',
    keyword: 'private',
    jsonCondition: { path: 'secret', op: 'eq', value: 'private' },
  },
  ping: { host: 'fixture.test' },
  tcp: { host: 'fixture.test', port: 80 },
  dns: { host: 'fixture.test', expectedAddress: '192.168.1.2' },
  tls: { host: 'fixture.test' },
  websocket: { url: 'wss://fixture.test/private' },
  heartbeat: { graceSec: 0 },
}

describe('monitor registration and configuration', () => {
  it('registers seven independently loadable providers with bilingual forms and safe round trips', () => {
    const ids = Object.keys(valid)
    expect([...registered.keys()].sort()).toEqual([...ids].sort())
    expect(monitorPlugins.map((p) => p.id).sort()).toEqual(ids.map((id) => 'monitor-' + id).sort())
    expect(provider('heartbeat').push).toBe(true)
    for (const [id, config] of Object.entries(valid)) {
      const monitor = provider(id)
      const normalized = monitor.validate(config)
      expect(monitor.validate(JSON.parse(JSON.stringify(normalized)))).toEqual(normalized)
      expect(() => monitor.validate({ ...config, extra: 'private' })).toThrow()
      const visible = publicConfig(monitor.fields, normalized)
      expect(JSON.stringify(visible)).not.toMatch(/private|fixture|192\.168/)
      expect(monitor.fields.length).toBeGreaterThan(0)
      const keys = monitor.fields.map((field) => field.key)
      expect(new Set(keys).size).toBe(keys.length)
      for (const field of monitor.fields) {
        expect(field.label.en.trim()).toBeTruthy()
        expect(field.label.zh.trim()).toBeTruthy()
        expect(field.description?.en.trim()).toBeTruthy()
        expect(field.description?.zh.trim()).toBeTruthy()
        if (field.required) expect(() => monitor.validate({ ...config, [field.key]: '   ' })).toThrow()
        for (const option of field.options ?? []) {
          expect(option.label.en).toBeTruthy()
          expect(option.label.zh).toBeTruthy()
        }
      }
    }
  })

  it('rejects malformed configuration instead of saving data that cannot be loaded again', () => {
    const http = provider('http')
    expect(() => http.validate({ url: 'https://fixture.test/', method: '' })).toThrow()
    expect(() => http.validate({ url: 'https://fixture.test/' + '服'.repeat(1024) })).toThrow()
    expect(() => provider('heartbeat').validate(JSON.parse('[]'))).toThrow()
  })

  it('rejects invalid targets and thresholds before contacting a service', () => {
    const cases = [
      ['tcp', { host: 'host:443', port: 443 }],
      ['tcp', { host: 'a', port: 0 }],
      ['tcp', { host: 'a', port: 123.5 }],
      ['tcp', { host: 'a', port: 65_536 }],
      ['tls', { host: 'https://private' }],
      ['tls', { host: 'a', warningDays: -1 }],
      ['dns', { host: '127.0.0.1' }],
      ['dns', { host: 'a', expectedAddress: 'private' }],
      ['websocket', { url: 'https://fixture.test' }],
      ['websocket', { url: 'ws+unix:///private' }],
      ['websocket', { url: 'wss://user:private@fixture.test' }],
      ['heartbeat', { graceSec: -1 }],
      ['heartbeat', { graceSec: 0.5 }],
    ] as const
    for (const [id, config] of cases) {
      expect(() => provider(id).validate(config)).toThrow(/^((?!private).)*$/)
    }
  })

  it('keeps network errors, targets and cancellation reasons out of monitor messages', async () => {
    for (const [id, config] of Object.entries(valid)) {
      if (id !== 'heartbeat') {
        const failed = await provider(id).check(input(config))
        expect(failed.ok).toBe(false)
        expect(JSON.stringify(failed)).not.toMatch(/private|fixture|192\.168/)
      }
      const signal = AbortSignal.abort(new Error('private reason'))
      const cancelled = await provider(id).check(input(config, { signal }))
      expect(cancelled.ok).toBe(false)
      expect(JSON.stringify(cancelled)).not.toMatch(/private|fixture|192\.168/)
    }
  })
})

describe('HTTP checks', () => {
  const http = provider('http')
  const url = 'https://fixture.test/ready'
  const response = (body: string, status = 200) => ({
    ...input({}).network,
    request: async () => ({ body, status, headers: {} }),
  })

  it('sends configured requests and requires all configured conditions to match', async () => {
    const port = await listen(
      createServer(async (req, res) => {
        let body = ''
        for await (const chunk of req) body += chunk
        res.writeHead(
          req.method === 'PATCH' && req.headers['x-fixture'] === 'test' && body === 'ping' ? 202 : 400,
        )
        res.end('{"services":[{"ready":true,"msg":"已上线"}]}')
      }),
    )
    const config = {
      url: `http://127.0.0.1:${port}/`,
      method: 'PATCH',
      headers: { 'X-Fixture': 'test' },
      body: 'ping',
      statusCodes: '200, 202-204',
      keyword: '已上线',
      jsonCondition: { path: 'services.0.ready', op: 'eq', value: true },
    }
    const network = createNetwork(['127.0.0.1'])
    await expect(http.check(input(config, { network }))).resolves.toMatchObject({ ok: true, code: 202 })
    for (const update of [
      { keyword: 'private' },
      { statusCodes: '200' },
      { jsonCondition: { path: 'services.0.ready', op: 'eq', value: 'true' } },
    ]) {
      const result = await http.check(input({ ...config, ...update }, { network }))
      expect(result).toMatchObject({ ok: false, code: 202 })
      expect(result.message).not.toMatch(/private|127\.0|已上线/)
    }
  })

  it('rejects unexpected statuses by default and does not report response data', async () => {
    for (const status of [199, 300, 404, 500]) {
      const result = await http.check(input({ url }, { network: response('private', status) }))
      expect(result).toMatchObject({ ok: false, code: status })
      expect(result.message).not.toContain('private')
    }
  })

  it('only compares typed own properties of valid JSON and treats missing paths as failures', async () => {
    const cases = [
      ['{"ok":null}', { path: 'ok', op: 'exists' }, true],
      ['{}', { path: 'toString', op: 'exists' }, false],
      ['{}', { path: 'ok', op: 'ne', value: false }, false],
      ['private', { path: 'ok', op: 'exists' }, false],
      ['{"n":3}', { path: 'n', op: 'gte', value: 3 }, true],
      ['{"n":"3"}', { path: 'n', op: 'gt', value: 2 }, false],
      ['{"n":3}', { path: 'n', op: 'lt', value: 4 }, true],
      ['{"n":3}', { path: 'n', op: 'lte', value: 2 }, false],
      ['{"state":"online"}', { path: 'state', op: 'contains', value: 'line' }, true],
    ] as const
    for (const [body, jsonCondition, ok] of cases) {
      const result = await http.check(input({ url, jsonCondition }, { network: response(body) }))
      expect(result.ok).toBe(ok)
    }
  })

  it('validates URL, methods, framing, status ranges and non-executable JSON conditions', () => {
    for (const config of [
      { url: 'file:///private' },
      { url: 'http://user:private@fixture.test' },
      { url: 'http://fixture.test:0/' },
      { method: 'CONNECT' },
      { method: 'HEAD', body: 'private' },
      { statusCodes: '200-199' },
      { statusCodes: '600' },
      { statusCodes: '200,,204' },
      { headers: { Authorization: 'private\r\nHeader: evil' } },
      { headers: { HOST: 'private' } },
      { headers: { 'Content-Length': '12' } },
      { headers: { a: 1 } },
      { headers: ['private'] },
      { body: 'a'.repeat(65537), method: 'POST' },
      ...[
        { path: '__proto__.private', op: 'exists' },
        { path: 'constructor.prototype', op: 'exists' },
        { path: 'ok()', op: 'eq', value: true },
        { path: 'ok', op: 'eval', value: 'private' },
        { path: 'ok', op: 'gt', value: '10' },
        { path: 'ok', op: 'eq', value: {} },
        { path: 'ok', op: 'eq' },
      ].map((jsonCondition) => ({ jsonCondition })),
    ])
      expect(() => http.validate({ url, ...config })).toThrow(/^((?!private).)*$/)
  })
})

describe('TCP, DNS and WebSocket checks', () => {
  it('connects a TCP socket to the selected IP and closes it after the handshake', async () => {
    const server = tcpServer()
    const port = await listen(server)
    const closed = new Promise<void>((resolve) =>
      server.once('connection', (socket) => socket.once('close', resolve)),
    )
    const network = {
      ...input({}).network,
      resolve: vi.fn(async () => ({ address: '127.0.0.1', family: 4 as const })),
    }
    const result = await provider('tcp').check(input({ host: 'fixture.test', port }, { network }))
    expect(result.ok).toBe(true)
    expect(network.resolve).toHaveBeenCalledTimes(1)
    await closed
  })

  it('checks the first approved DNS answer without opening any connection', async () => {
    const network = {
      ...input({}).network,
      resolve: async () => ({ address: 'fd42::1', family: 6 as const }),
    }
    for (const [expectedAddress, ok] of [
      [undefined, true],
      ['fd42:0:0:0:0:0:0:1', true],
      ['192.168.1.2', false],
    ] as const) {
      const result = await provider('dns').check(
        input({ host: 'fixture.test', expectedAddress }, { network }),
      )
      expect(result.ok).toBe(ok)
      expect(result.message).not.toMatch(/fd42|fixture|192\.168/)
    }
  })

  it('performs a pinned WebSocket upgrade with the original Host and no redirect', async () => {
    const server = createServer((_req, res) => {
      res.writeHead(302, { location: '/socket' })
      res.end()
    })
    const port = await listen(server)
    const ws = new WebSocketServer({ noServer: true })
    const targets: string[] = []
    server.on('upgrade', (req, socket, head) => {
      targets.push(req.headers.host + req.url!)
      if (req.url !== '/socket') return socket.end('HTTP/1.1 302 Found\r\nLocation: /socket\r\n\r\n')
      ws.handleUpgrade(req, socket, head, (client) => client.on('error', () => client.terminate()))
    })
    const network = {
      ...input({}).network,
      resolve: async () => ({ address: '127.0.0.1', family: 4 as const }),
    }
    const host = `fixture.test:${port}`
    const check = (path: string) =>
      provider('websocket').check(input({ url: `ws://${host}/${path}` }, { network }))
    await expect(check('socket')).resolves.toMatchObject({ ok: true })
    await expect(check('redirect')).resolves.toMatchObject({ ok: false })
    expect(targets).toEqual([host + '/socket', host + '/redirect'])
    ws.close()
  })
})

it('uses creation time until the first heartbeat and counts grace from the latest push', async () => {
  const check = (now: number, lastHeartbeatAt: number | null, graceSec = 0) =>
    provider('heartbeat').check(input({ graceSec }, { now, lastHeartbeatAt, createdAt: 1000 }))
  await expect(check(61_000, null)).resolves.toMatchObject({ ok: true })
  await expect(check(61_001, null)).resolves.toMatchObject({ ok: false })
  await expect(check(120_000, 55_000, 5)).resolves.toMatchObject({ ok: true })
  await expect(check(120_001, 55_000, 5)).resolves.toMatchObject({ ok: false })
})
