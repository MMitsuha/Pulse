import { createServer } from 'node:http'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createNetwork } from '../../packages/server/src/network'
import { listen } from './fixtures'

// Simulate system resolution, including mixed records, without querying any external resolver.
const lookup = vi.hoisted(() => vi.fn())
vi.mock('node:dns/promises', () => ({ lookup }))
beforeEach(() => {
  lookup.mockReset().mockRejectedValue(new Error('private DNS error for fixture.test'))
})
const signal = new AbortController().signal
const loopback = { address: '127.0.0.1', family: 4 }
const publicV4 = { address: '93.184.216.34', family: 4 }
const publicV6 = { address: '2606:4700:4700::1111', family: 6 }

describe('outbound destination policy', () => {
  it('accepts unicast answers only after requesting every address', async () => {
    lookup.mockResolvedValueOnce([publicV4, publicV6])
    await expect(createNetwork().resolve('fixture.test', signal)).resolves.toEqual(publicV4)
    expect(lookup).toHaveBeenCalledWith('fixture.test', expect.objectContaining({ all: true }))
    await expect(createNetwork().resolve('[2606:4700:4700::1111]', signal)).resolves.toEqual(publicV6)
  })

  it('refuses a whole answer set containing a disallowed or invalid address', async () => {
    for (const answers of [
      [],
      [publicV4, loopback],
      [publicV6, { address: 'fd42::1', family: 6 }],
      [publicV4, { address: 'not-an-ip', family: 4 }],
      [{ address: '127.0.0.1', family: 6 }],
    ]) {
      lookup.mockResolvedValueOnce(answers)
      await expect(createNetwork().resolve('fixture.test', signal)).rejects.toThrow()
    }
  })

  it('requires an exact administrative exception for each private name or literal', async () => {
    for (const address of ['10.1.2.3', '172.16.0.1', '192.168.0.1', '127.0.0.1', '::1', 'fd42::1']) {
      await expect(createNetwork().resolve(address, signal)).rejects.toThrow()
      await expect(createNetwork([address]).resolve(address, signal)).resolves.toMatchObject({ address })
    }
    lookup.mockResolvedValue([loopback])
    const network = createNetwork(['FIXTURE.test', '127.0.0.1'])
    await expect(network.resolve('fixture.test.', signal)).resolves.toEqual(loopback)
    await expect(network.resolve('child.fixture.test', signal)).rejects.toThrow()
    await expect(network.resolve('other.test', signal)).rejects.toThrow()
    await expect(createNetwork(['*.test']).resolve('fixture.test', signal)).rejects.toThrow()
    await expect(createNetwork(['10.0.0.0/8']).resolve('10.1.2.3', signal)).rejects.toThrow()
    await expect(createNetwork(['fixture.test']).resolve('127.0.0.1', signal)).rejects.toThrow()
  })

  it('denies metadata, non-routable and transition ranges even with an exception', async () => {
    const forbidden = [
      '0.0.0.0',
      '0.0.0.1',
      '169.254.169.254',
      '169.254.170.2',
      '168.63.129.16',
      '100.100.100.200',
      '192.0.2.1',
      '198.18.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::2',
      '::ffff:127.0.0.1',
      '::ffff:a9fe:a9fe',
      '64:ff9b::a9fe:a9fe',
      'fe80::1',
      'fd00:ec2::254',
      'fd20:ce::254',
      'fd00::a9fe:a9fe',
      'ff02::1',
      '2001:db8::1',
      '2002:7f00:1::1',
      'metadata.google.internal',
      'instance-data.ec2.internal',
    ]
    const network = createNetwork(forbidden)
    lookup.mockResolvedValue([loopback])
    for (const host of forbidden) await expect(network.resolve(host, signal), host).rejects.toThrow()
    lookup.mockResolvedValue([{ address: '169.254.169.254', family: 4 }])
    await expect(createNetwork(['fixture.test']).resolve('fixture.test', signal)).rejects.toThrow()
  })

  it('rejects malformed host names before resolution', async () => {
    lookup.mockResolvedValue([publicV4])
    for (const host of [
      '',
      'a..b',
      'http://fixture.test',
      'a@b',
      'a:80',
      'a/secret',
      'a?secret',
      'fe80::1%lo0',
    ]) {
      await expect(createNetwork().resolve(host, signal)).rejects.toThrow()
    }
    expect(lookup).not.toHaveBeenCalled()
  })

  it('stops pending DNS work promptly without leaking abort reasons or resolver errors', async () => {
    const network = createNetwork()
    await expect(network.resolve('fixture.test', signal)).rejects.toThrow(/^((?!fixture|private).)*$/)
    lookup.mockImplementationOnce(() => new Promise(() => {}))
    const controller = new AbortController()
    const pending = network.resolve('fixture.test', controller.signal)
    controller.abort(new Error('private reason'))
    await expect(pending).rejects.toMatchObject({
      name: 'AbortError',
      message: expect.not.stringContaining('private'),
    })
    await expect(network.resolve('fixture.test', controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(lookup).toHaveBeenCalledTimes(2)
  })

  it('enforces its own deadline even when the caller has none', async () => {
    lookup.mockImplementationOnce(() => new Promise(() => {}))
    const timer = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(timer.signal)
    try {
      const pending = createNetwork().resolve('fixture.test', signal)
      timer.abort(new DOMException('private', 'TimeoutError'))
      await expect(pending).rejects.toMatchObject({
        name: 'TimeoutError',
        message: expect.not.stringContaining('private'),
      })
    } finally {
      timeout.mockRestore()
    }
  })
})

describe('bounded pinned HTTP requests', () => {
  it('connects exactly once to a checked address and preserves Host, path, method and body', async () => {
    const port = await listen(
      createServer(async (req, res) => {
        let data = ''
        for await (const chunk of req) data += chunk
        res.writeHead(201, { 'X-Service': 'ready' })
        res.end(JSON.stringify([req.headers.host, req.url, req.method, req.headers['x-probe'], data]))
      }),
    )
    lookup.mockResolvedValueOnce([loopback])
    const result = await createNetwork(['fixture.test']).request(
      `http://fixture.test:${port}/ready?q=1`,
      {
        signal,
        method: 'POST',
        headers: { 'X-Probe': 'yes' },
        body: '服务',
      },
    )
    expect(result).toMatchObject({ status: 201, headers: { 'x-service': 'ready' } })
    expect(JSON.parse(result.body)).toEqual([
      `fixture.test:${port}`,
      '/ready?q=1',
      'POST',
      'yes',
      '服务',
    ])
    expect(lookup).toHaveBeenCalledTimes(1)
  })

  it('neither contacts a denied target nor follows a redirect', async () => {
    const paths: string[] = []
    const port = await listen(
      createServer((req, res) => {
        paths.push(req.url!)
        res.writeHead(302, { location: '/second' })
        res.end()
      }),
    )
    const url = `http://127.0.0.1:${port}/first`
    await expect(createNetwork().request(url, { signal })).rejects.toThrow()
    await expect(createNetwork(['127.0.0.1']).request(url, { signal })).resolves.toMatchObject({
      status: 302,
    })
    expect(paths).toEqual(['/first'])
  })

  it('counts streaming bytes, including multi-byte text, and rejects over-limit bodies', async () => {
    const port = await listen(
      createServer((_req, res) => {
        res.write('服')
        res.end('务')
      }),
    )
    const network = createNetwork(['127.0.0.1'])
    const url = `http://127.0.0.1:${port}`
    await expect(network.request(url, { signal, maxBytes: 6 })).resolves.toMatchObject({ body: '服务' })
    await expect(network.request(url, { signal, maxBytes: 5 })).rejects.toThrow(/large|limit/i)
    await expect(network.request(url, { signal, maxBytes: NaN })).rejects.toThrow()
  })

  it('retains a hard byte ceiling even when the caller requests a larger one', async () => {
    const port = await listen(createServer((_req, res) => res.end(Buffer.alloc(1024 * 1024 + 1))))
    const network = createNetwork(['127.0.0.1'])
    await expect(
      network.request(`http://127.0.0.1:${port}`, { signal, maxBytes: 2 * 1024 * 1024 }),
    ).rejects.toThrow(/large|limit/i)
  })

  it('rejects truncated bodies and never returns a successful partial result', async () => {
    const port = await listen(
      createServer((_req, res) => {
        res.writeHead(200, { 'Content-Length': '100' })
        res.write('private', () => res.destroy())
      }),
    )
    const network = createNetwork(['127.0.0.1'])
    await expect(network.request(`http://127.0.0.1:${port}/private`, { signal })).rejects.toThrow(
      /^((?!private|127\.0).)*$/,
    )
  })

  it('closes a stalled response on cancellation and hides URL, headers and reason', async () => {
    const controller = new AbortController()
    const port = await listen(
      createServer((_req, res) => {
        res.write('first chunk')
        controller.abort(new Error('private abort'))
      }),
    )
    const network = createNetwork(['127.0.0.1'])
    await expect(
      network.request(`http://127.0.0.1:${port}/private?key=private`, {
        signal: controller.signal,
        headers: { Authorization: 'private' },
      }),
    ).rejects.toMatchObject({
      name: 'AbortError',
      message: expect.not.stringMatching(/private|127\.0\.0\.1/),
    })
  })

  it('blocks unsupported URLs, request framing overrides and invalid headers before dispatch', async () => {
    const network = createNetwork(['127.0.0.1'])
    const url = 'http://fixture.test/private'
    for (const source of [
      'ftp://fixture.test',
      'http://user:private@fixture.test',
      'http://fixture.test:0',
      'private',
      'http://fixture.test/#private',
      'http:fixture.test',
      'http://fixture.test/path\u0000',
      'https://fixture.test/' + '服'.repeat(1024),
    ]) {
      await expect(network.request(source, { signal })).rejects.toThrow(/^((?!fixture|private).)*$/)
    }
    for (const key of [
      'Host',
      'cOnTeNt-LeNgTh',
      'Transfer-Encoding',
      'Upgrade',
      'Connection',
      'invalid name',
    ]) {
      await expect(network.request(url, { signal, headers: { [key]: 'private' } })).rejects.toThrow()
    }
    await expect(network.request(url, { signal, headers: { test: 'bad\r\nprivate' } })).rejects.toThrow()
    await expect(network.request(url, { signal, method: 'CONNECT' })).rejects.toThrow()
    expect(lookup).not.toHaveBeenCalled()
  })
})
