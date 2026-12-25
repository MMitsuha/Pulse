import { expect, it, onTestFinished } from 'vitest'
import { createServer } from 'node:http'
import { provider, input } from './providers/monitors'
import { listen } from './providers/fixtures'
import { credentials, fixture } from './helpers/app'
import { createNetwork } from '../packages/server/src/network'
import type { HttpPhase, Sample } from '../packages/types/src'

it('validates grouped conditions across same-origin steps and captures real timing without retaining bodies', async () => {
  const port = await listen(
    createServer((req, res) => {
      if (req.url === '/redirect') {
        res.writeHead(302, { Location: '/entry' }).end()
        return
      }
      res.setHeader('Content-Type', 'application/json')
      res.setHeader('X-Service', 'pulse')
      if (req.url === '/entry') res.end('{"id":"a/b","ok":true}')
      else if (req.url === '/items/a%2Fb') res.end('{"items":[1,2]}')
      else res.writeHead(404).end()
    }),
  )
  const config = {
    url: 'http://127.0.0.1:' + port + '/redirect',
    maxRedirects: 2,
    journey: {
      assertions: {
        all: [
          { header: 'content-type', contains: 'json' },
          { header: 'x-service', equals: 'pulse' },
          { any: [{ keyword: 'never' }, { json: { path: 'ok', op: 'eq', value: true } }] },
        ],
      },
      capture: { key: 'id' },
      steps: [
        {
          path: '/items/{{key}}',
          assertions: {
            all: [
              { size: { min: 2, max: 200 } },
              { length: { path: 'items', eq: 2, min: 1, max: 5 } },
              { schema: { type: 'object', required: ['items'] } },
            ],
          },
        },
      ],
    },
  }
  const trace: HttpPhase[] = []
  const net = createNetwork(['127.0.0.1'])
  const http = provider('http')
  expect(await http.check({ ...input(config, { network: net }), trace })).toMatchObject({ ok: true })
  expect(trace).toMatchObject([
    { step: 1, hop: 0, code: 302, address: '127.0.0.1' },
    { step: 1, hop: 1, code: 200, address: '127.0.0.1' },
    { step: 2, hop: 0, code: 200, protocol: 'HTTP/1.1' },
  ])
  expect(JSON.stringify(trace)).not.toMatch(/entry|items|a%2F/)
  for (const path of ['//other.example/', '/\\bad.test/', 'https://other.example/path', '/{{unknown}}'])
    expect(() => http.validate({ ...config, journey: { steps: [{ path }] } })).toThrow()
  expect(() =>
    http.validate({
      ...config,
      journey: { assertions: { schema: { type: 'object', properties: [] } } },
    }),
  ).toThrow()
  expect(
    (
      await http.check(
        input({ ...config, journey: { assertions: { keyword: 'absent' } } }, { network: net }),
      )
    ).ok,
  ).toBe(false)
  expect(
    (
      await http.check(
        input(
          { ...config, journey: { assertions: { length: { path: 'id', min: 1 } } } },
          { network: net },
        ),
      )
    ).ok,
  ).toBe(false)
  expect(
    await http.check(
      input(
        { ...config, journey: { capture: { missing: 'nope' }, steps: [{ path: '/{{missing}}' }] } },
        { network: net },
      ),
    ),
  ).toMatchObject({ ok: false, message: 'Variable missing at step 1' })
})

it('hides resolved probe IP addresses from viewers in sample diagnostics', async () => {
  const f = await fixture()
  onTestFinished(f.close)
  await f.setup()
  await f.app.configure('scheduler', { enabled: false })
  const { id } = await f.api<{ id: string }>('/monitors', 'POST', {
    name: 'Health',
    provider: 'http',
    allowPrivate: true,
    config: { url: f.base + '/healthz' },
  })
  const jobs = f.app.ctx.get('monitors')!
  const [job] = await jobs.claim(1, Date.now() + 1000)
  const trace: HttpPhase[] = []
  const result = await f.app.ctx
    .get('providers')!
    .monitors.get('http')!
    .check({
      ...job,
      trace,
      now: Date.now(),
      signal: new AbortController().signal,
      network: createNetwork(['127.0.0.1']),
    })
  await jobs.finish(job, { ...result, trace }, 1, Date.now())
  const adminSamples = await f.api<Sample[]>('/monitors/' + id + '/results')
  expect(adminSamples[0].trace?.[0].address).toBe('127.0.0.1')
  await f.api('/users', 'POST', { ...credentials, username: 'viewer', role: 'viewer' })
  await f.api('/login', 'POST', { ...credentials, username: 'viewer' })
  const viewerSamples = await f.api<Sample[]>('/monitors/' + id + '/results')
  expect(viewerSamples[0].trace?.[0].address).toBeUndefined()
  expect(viewerSamples[0].trace?.[0].code).toBe(200)
})
