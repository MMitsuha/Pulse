import { once } from 'node:events'
import { createServer } from 'node:http'
import { expect, it, onTestFinished } from 'vitest'
import { createNetwork } from '../../packages/server/src/network'
import { input, message, provider } from './fixtures'

it('respects the real network policy, preserves the webhook contract and never follows redirects', async () => {
  const requests: Array<{
    path?: string
    authorization?: string
    key?: string | string[]
    body: unknown
  }> = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(chunk)
    const text = Buffer.concat(chunks).toString()
    requests.push({
      path: req.url,
      authorization: req.headers.authorization,
      key: req.headers['idempotency-key'],
      body: text && JSON.parse(text),
    })
    if (req.url === '/redirect') res.writeHead(307, { Location: '/not-allowed' }).end()
    else if (req.url === '/oversize') res.end('x'.repeat(65 * 1024))
    else res.writeHead(204).end()
  })
  onTestFinished(() => server[Symbol.asyncDispose]())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture address')
  const url = 'http://127.0.0.1:' + address.port
  const network = createNetwork(['127.0.0.1'])
  const send = (path: string, policy = network) =>
    provider('webhook').send(
      input('webhook', {
        signal: AbortSignal.timeout(3000),
        network: policy,
        config: { url: url + path, token: 'fixture-only' },
      }),
    )
  await expect(send('/blocked', createNetwork())).rejects.toThrow(/network/i)
  expect(requests).toHaveLength(0)
  await send('/notify?channel=operations')
  expect(requests).toEqual([
    {
      path: '/notify?channel=operations',
      authorization: 'Bearer fixture-only',
      key: message.idempotencyKey,
      body: message,
    },
  ])
  await expect(send('/redirect')).rejects.toThrow(/HTTP 307/)
  await expect(send('/oversize')).rejects.toThrow(/network/i)
  expect(requests.map((request) => request.path)).toEqual([
    '/notify?channel=operations',
    '/redirect',
    '/oversize',
  ])
})
