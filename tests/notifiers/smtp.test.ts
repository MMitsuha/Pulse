import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { createServer, type Socket } from 'node:net'
import { createSecureContext, getCACertificates, setDefaultCACertificates, TLSSocket } from 'node:tls'
import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import type { Network } from '@pulse/sdk'
import { configs, input, message, provider } from './fixtures'

function temporaryIdentity() {
  const pem = execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-days',
      '1',
      '-config',
      fileURLToPath(new URL('./smtp.cnf', import.meta.url)),
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  )
  const split = pem.indexOf('-----BEGIN CERTIFICATE-----')
  if (split < 1) throw new Error('Missing SMTP test certificate')
  return { key: pem.slice(0, split), cert: pem.slice(split) }
}
const identity = temporaryIdentity()
const secureContext = createSecureContext(identity)
type Behavior = 'accept' | 'reject' | 'auth-failed' | 'no-tls' | 'hold' | 'hold-data' | 'disconnect'

async function fixture(secure: boolean, behavior: Behavior = 'accept', trusted = true) {
  const trust = getCACertificates()
  if (trusted) setDefaultCACertificates([identity.cert])
  const sockets = new Set<Socket>()
  const commands: string[] = []
  const receipts: string[] = []
  const names: Array<string | false | null> = []
  const resolved: string[] = []
  let markWaiting!: () => void
  const waiting = new Promise<void>((resolve) => {
    markWaiting = resolve
  })
  let markClosed!: () => void
  const closed = new Promise<void>((resolve) => {
    markClosed = resolve
  })

  function tls(socket: Socket, greet: boolean) {
    const encrypted = new TLSSocket(socket, { isServer: true, secureContext })
    encrypted.on('error', () => encrypted.destroy())
    encrypted.once('secure', () => {
      names.push(encrypted.servername)
      converse(encrypted, greet)
    })
  }

  function converse(socket: Socket, greet: boolean) {
    if (behavior === 'hold') return markWaiting()
    if (greet) socket.write('220 fixture ready\r\n')
    let buffer = ''
    let mail: string[] | undefined
    const data = (chunk: Buffer) => {
      buffer += chunk.toString('utf8')
      while (buffer.includes('\r\n')) {
        const index = buffer.indexOf('\r\n')
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        if (mail) {
          if (line === '.') {
            receipts.push(mail.join('\r\n'))
            mail = undefined
            if (behavior === 'hold-data') return markWaiting()
            socket.write('250 queued\r\n')
          } else mail.push(line)
          continue
        }
        commands.push(line)
        if (line.startsWith('EHLO')) {
          const options =
            socket instanceof TLSSocket || behavior === 'no-tls' ? 'AUTH PLAIN' : 'STARTTLS'
          socket.write('250-fixture\r\n250 ' + options + '\r\n')
        } else if (line === 'STARTTLS') {
          if (behavior === 'no-tls') {
            socket.write('454 TLS unavailable, private-value\r\n')
            continue
          }
          socket.removeListener('data', data)
          socket.write('220 start TLS\r\n')
          tls(socket, false)
          return
        } else if (line.startsWith('AUTH ')) {
          socket.write(behavior === 'auth-failed' ? '535 private-value\r\n' : '235 OK\r\n')
        } else if (line.startsWith('RCPT TO:') && behavior === 'reject') {
          socket.write('550 private-value\r\n')
        } else if (line === 'DATA') {
          mail = []
          socket.write('354 proceed\r\n')
        } else socket.write('250 OK\r\n')
      }
    }
    socket.on('data', data)
  }
  const server = createServer((socket) => {
    if (behavior === 'disconnect') return socket.resetAndDestroy()
    sockets.add(socket)
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      sockets.delete(socket)
      markClosed()
    })
    if (secure) tls(socket, true)
    else converse(socket, true)
  })
  onTestFinished(async () => {
    setDefaultCACertificates(trust)
    for (const socket of sockets) socket.destroy()
    await server[Symbol.asyncDispose]()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture address')
  const network: Network = {
    ...input('email').network,
    async resolve(host, signal) {
      signal.throwIfAborted()
      resolved.push(host)
      return { address: '127.0.0.1', family: 4 }
    },
  }
  const config = { ...configs.email, port: address.port, secure }
  return {
    send: (signal?: AbortSignal) =>
      provider('email').send(
        input('email', {
          config,
          network,
          signal: signal ?? AbortSignal.timeout(3000),
          message: { ...message, title: 'Site status\r\nBcc: injection@example.test' },
        }),
      ),
    config,
    network,
    receipts,
    commands,
    names,
    resolved,
    waiting,
    closed,
  }
}

it.each([true, false])(
  'sends SMTP with a pinned IP, original TLS name and repeatable Message-ID (implicit TLS %s)',
  async (secure) => {
    const server = await fixture(secure)
    await server.send()
    await server.send()
    expect(server.resolved).toEqual([configs.email.host, configs.email.host])
    expect(server.names).toEqual([configs.email.host, configs.email.host])
    expect(server.commands.includes('STARTTLS')).toBe(!secure)
    expect(server.commands.filter((line) => line.startsWith('AUTH PLAIN '))).toHaveLength(2)
    expect(server.commands).toContain('RCPT TO:<oncall@example.test>')
    expect(server.receipts).toHaveLength(2)
    for (const mail of server.receipts) {
      expect(mail).toContain(message.body)
      // Unfold long header lines before checking the Message-ID (RFC 5322 §2.2.3).
      expect(mail.replace(/\r\n(?=[ \t])/g, '')).toContain(
        'Message-ID: <058a427ca8d2787735636ec7621804d62472d1581a12969f7de7ac0d87f31e31@example.test>',
      )
      expect(mail).not.toMatch(/^Bcc:/im)
    }
  },
)

it.each([true, false])(
  'rejects untrusted certificates before SMTP authentication (implicit TLS %s)',
  async (secure) => {
    const server = await fixture(secure, 'accept', false)
    await expect(server.send()).rejects.toThrow(/TLS|certificat/i)
    expect(server.commands.some((line) => line.startsWith('AUTH'))).toBe(false)
  },
)

it('rejects valid certificates issued for another host', async () => {
  const server = await fixture(true)
  server.config.host = 'wrong.example.test'
  await expect(server.send()).rejects.toThrow(/TLS|certificat/i)
  expect(server.receipts).toHaveLength(0)
})

it('keeps an anonymous relay encrypted and does not send an AUTH command', async () => {
  const server = await fixture(false)
  const { host, from, to, port, secure } = server.config
  await provider('email').send(
    input('email', {
      config: { host, from, to, port, secure },
      network: server.network,
      signal: AbortSignal.timeout(3000),
    }),
  )
  expect(server.commands).toContain('STARTTLS')
  expect(server.commands.some((command) => command.startsWith('AUTH'))).toBe(false)
  expect(server.receipts).toHaveLength(1)
})

it('handles immediate SMTP disconnects without leaving an uncaught socket error', async () => {
  const server = await fixture(true, 'disconnect')
  await expect(server.send()).rejects.toThrow(/SMTP/i)
  expect(server.receipts).toHaveLength(0)
})

it('never downgrades to plaintext when STARTTLS is refused', async () => {
  const server = await fixture(false, 'no-tls')
  const result = server.send()
  await expect(result).rejects.toThrow(/TLS/)
  await expect(result).rejects.not.toThrow(/private-value/)
  expect(server.commands.some((line) => line.startsWith('AUTH') || line.startsWith('MAIL'))).toBe(false)
})

it.each([
  ['reject', 550],
  ['auth-failed', 535],
] as const)('reports %s with a safe SMTP status only', async (behavior, code) => {
  const server = await fixture(true, behavior)
  const result = server.send()
  await expect(result).rejects.toThrow(String(code))
  await expect(result).rejects.not.toThrow(/private-value|fixture|example\.test|test-only/)
  expect(server.receipts).toHaveLength(0)
})

it.each([
  ['hold', true],
  ['hold-data', true],
  ['hold-data', false],
] as const)(
  'aborts a stalled SMTP exchange and closes its socket during %s (implicit TLS %s)',
  async (behavior, secure) => {
    const server = await fixture(secure, behavior)
    const controller = new AbortController()
    const pending = server.send(controller.signal)
    await Promise.race([server.waiting, pending])
    controller.abort(new Error('private-value'))
    await expect(pending).rejects.toThrow(/cancel|abort/i)
    await expect(pending).rejects.not.toThrow(/private-value/)
    await server.closed
  },
  3000,
)

it('respects the deadline on a stalled SMTP session', async () => {
  const server = await fixture(true, 'hold')
  await expect(server.send(AbortSignal.timeout(300))).rejects.toThrow(/timed out/i)
  await server.closed
}, 3000)

it('never opens a socket after an address is rejected or a delivery is cancelled during resolution', async () => {
  const server = await fixture(false)
  server.network.resolve = async () => {
    throw new Error('private-value')
  }
  await expect(server.send()).rejects.toThrow(/network|resol|address/i)
  await expect(server.send()).rejects.not.toThrow(/private-value/)
  const controller = new AbortController()
  server.network.resolve = async () => {
    controller.abort()
    return { address: '127.0.0.1', family: 4 }
  }
  await expect(server.send(controller.signal)).rejects.toThrow(/cancel|abort/i)
  expect(server.commands).toHaveLength(0)
})

it.each([true, false])(
  'uses the selected channel CA and a CONNECT tunnel for SMTP (implicit TLS %s)',
  async (secure) => {
    const { createServer: proxyServer } = await import('node:http')
    const { connect } = await import('node:net')
    const { listen } = await import('../providers/fixtures')
    const { openTunnel } = await import('../../packages/server/src/network/tunnel')
    const server = await fixture(secure, 'accept', false)
    const proxy = proxyServer()
    let requested = ''
    proxy.on('connect', (req, stream) => {
      requested = req.url!
      const upstream = connect(server.config.port, '127.0.0.1', () => {
        if (secure) stream.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        else
          upstream.once('data', (greeting) =>
            stream.write(
              Buffer.concat([Buffer.from('HTTP/1.1 200 Connection Established\r\n\r\n'), greeting]),
            ),
          )
        stream.pipe(upstream)
        if (secure) upstream.pipe(stream)
        else upstream.once('data', () => upstream.pipe(stream))
      })
      upstream.on('error', () => stream.destroy())
      stream.on('close', () => upstream.destroy())
    })
    const proxyUrl = 'http://127.0.0.1:' + (await listen(proxy))
    server.network.tunnel = (address, port, signal) =>
      openTunnel(proxyUrl, address, port, signal, [], true)
    Object.assign(server.network, { caPem: identity.cert })
    await server.send()
    expect(requested).toBe('127.0.0.1:' + server.config.port)
    expect(server.receipts).toHaveLength(1)
    expect(server.names).toEqual([configs.email.host])
  },
)
