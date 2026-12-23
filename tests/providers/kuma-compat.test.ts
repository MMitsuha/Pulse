import { request as httpRequest, type IncomingMessage } from 'node:http'
import { expect, it, vi } from 'vitest'
import { createNetwork } from '../../packages/server/src/network'
import { monitorSchema } from '../../packages/types/src'
import { input, provider } from './monitors'
import { fixture, credentials } from '../helpers/app'

it('retains 48 second HTTP and TCP timeouts and bounds very long checks', () => {
  const spec = { provider: 'http', name: 'Site', timeoutMs: 48000 }
  expect(monitorSchema.parse(spec).timeoutMs).toBe(48000)
  expect(monitorSchema.safeParse({ ...spec, timeoutMs: 60001 }).success).toBe(false)
})
it('allows either configured HTTPS origin on its own host, with secure session cookies', async () => {
  const app = await fixture({ publicOrigin: 'https://first.example.test,https://second.example.test' })
  try {
    // fetch replaces Host with its transport address. Model the reverse proxy's
    // preserved HTTP Host explicitly while still connecting only to the fixture.
    const post = (path: string, host: string, origin: string) =>
      new Promise<IncomingMessage>((resolve, reject) => {
        const req = httpRequest(
          app.base + '/api/' + path,
          { method: 'POST', headers: { host, origin, 'content-type': 'application/json' } },
          (res) => {
            res.resume()
            resolve(res)
          },
        )
        req.on('error', reject)
        req.end(JSON.stringify(credentials))
      })
    const response = await post('setup', 'first.example.test', 'https://first.example.test')
    expect(response.statusCode).toBe(200)
    expect(response.headers['set-cookie']?.[0]).toContain('Secure')
    for (const [host, origin, status] of [
      ['second.example.test', 'https://second.example.test', 200],
      ['first.example.test', 'https://second.example.test', 403],
      ['third.example.test', 'https://third.example.test', 403],
      ['first.example.test', 'http://first.example.test', 403],
    ] as const) {
      expect((await post('login', host, origin)).statusCode).toBe(status)
    }
  } finally {
    await app.close()
  }
})
it('pins an ICMP target to an approved numeric address and reports round-trip time', async () => {
  const p = provider('ping')
  const config = { host: '127.0.0.1', count: 1, packetSize: 56, waitSec: 2 }
  expect(p.validate(config)).toEqual(config)
  for (const c of [
    { host: 'bad host' },
    { count: 0 },
    { count: 1.5 },
    { packetSize: 65535 },
    { waitSec: 0 },
  ])
    expect(() => p.validate({ ...config, ...c })).toThrow()
  expect(await p.check(input(config, { network: createNetwork() }))).toMatchObject({
    ok: false,
    message: 'Local destination not allowed',
  })
  const result = await p.check(input(config, { network: createNetwork(['127.0.0.1']) }))
  expect(result).toMatchObject({ ok: true, message: 'ICMP echo received' })
  expect(result.latencyMs).toBeGreaterThanOrEqual(0)
  expect(JSON.stringify(result)).not.toContain(config.host)
})
it('honors cancellation of an ICMP check without leaking the destination', async () => {
  const controller = new AbortController()
  const check = provider('ping').check(
    input(
      { host: '127.0.0.1', count: 5 },
      { signal: controller.signal, network: createNetwork(['127.0.0.1']) },
    ),
  )
  setTimeout(() => controller.abort(), 100)
  expect(await check).toMatchObject({ ok: false, message: 'Check cancelled' })
})
it('follows only opt-in same-origin HTTP redirects and bounds loops', async () => {
  const http = provider('http')
  const url = 'https://fixture.test/health'
  const req = vi.fn(async (u: string) => ({
    status: u === url ? 302 : 200,
    headers: { location: '/ready' },
    body: '',
  }))
  const network = { ...input({}).network, request: req }
  expect((await http.check(input({ url }, { network }))).ok).toBe(false)
  expect((await http.check(input({ url, maxRedirects: 10 }, { network }))).ok).toBe(true)
  expect(req).toHaveBeenCalledTimes(3)
  for (const location of ['https://other.test/', url]) {
    req.mockClear().mockResolvedValue({ status: 302, headers: { location }, body: '' })
    expect((await http.check(input({ url, maxRedirects: 2 }, { network }))).ok).toBe(false)
    expect(req).toHaveBeenCalledTimes(location === url ? 3 : 1)
  }
})

it('limits optional login redirects to one configured HTTPS origin and strips credentials on crossing', async () => {
  const http = provider('http')
  const url = 'https://app.example.test/'
  const redirectOrigin = 'https://login.example.test'
  const opts = {
    url,
    method: 'GET',
    maxRedirects: 3,
    redirectOrigin,
    headers: { Authorization: 'token' },
  }
  const request = vi.fn(async (u: string) => ({
    status: u === url ? 301 : 200,
    body: '',
    headers: { location: redirectOrigin + '/login?next=%2F' },
  }))
  const network = { ...input({}).network, request }
  expect(await http.check(input(opts, { network }))).toMatchObject({ ok: true, code: 200 })
  expect(request).toHaveBeenNthCalledWith(
    1,
    url,
    expect.objectContaining({ headers: { authorization: 'token' } }),
  )
  expect(request).toHaveBeenNthCalledWith(
    2,
    redirectOrigin + '/login?next=%2F',
    expect.objectContaining({ headers: {} }),
  )
  for (const location of [
    redirectOrigin + '.other.test/',
    redirectOrigin + ':444/',
    'http://login.example.test/',
    'https://other.example.test/',
  ]) {
    request.mockClear().mockResolvedValue({ status: 302, headers: { location }, body: '' })
    expect(await http.check(input(opts, { network }))).toMatchObject({
      ok: false,
      message: 'Redirect blocked',
    })
    expect(request).toHaveBeenCalledTimes(1)
  }
  for (const invalid of [
    'http://login.example.test',
    'https://login.example.test/path',
    'https://name@other.example.test',
    'https://*.example.test',
    'https://login.example.test:443?x',
  ]) {
    expect(() => http.validate({ ...opts, redirectOrigin: invalid })).toThrow()
  }
})
