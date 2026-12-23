import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { mkdtempDisposableSync, readFileSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getCACertificates, setDefaultCACertificates, type TLSSocket } from 'node:tls'
import { WebSocketServer } from 'ws'
import { expect, it, vi } from 'vitest'
import { createNetwork } from '../../packages/server/src/network'
import { listen } from './fixtures'
import { input, provider } from './monitors'

vi.mock('node:dns/promises', () => ({
  lookup: async () => [{ address: '127.0.0.1', family: 4 }],
}))

// The throwaway key lives only in a private temporary directory during certificate generation.
function certificate() {
  using directory = mkdtempDisposableSync(join(tmpdir(), 'pulse-certificate-'))
  const keyFile = join(directory.path, 'key.pem')
  const cert = execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'ec',
      '-pkeyopt',
      'ec_paramgen_curve:prime256v1',
      '-nodes',
      '-keyout',
      keyFile,
      '-subj',
      '/CN=fixture.test',
      '-days',
      '30',
      '-addext',
      'subjectAltName=DNS:fixture.test',
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  )
  return { key: readFileSync(keyFile), cert }
}

it('checks the original TLS identity on HTTPS, TLS and WSS and warns before certificate expiry', async () => {
  const { key, cert } = certificate()
  const hosts: string[] = []
  const server = createServer({ key, cert }, (req, res) => {
    hosts.push(req.headers.host!)
    res.end('verified')
  })
  const names = new Set<TLSSocket['servername']>()
  server.on('secureConnection', (socket: TLSSocket) => names.add(socket.servername))
  const port = await listen(server)
  const ws = new WebSocketServer({ server })
  const network = createNetwork(['fixture.test', 'wrong.test'])
  const signal = AbortSignal.timeout(5000)
  const request = (host: string) => network.request(`https://${host}:${port}/private`, { signal })
  const expires = new X509Certificate(cert).validToDate.getTime()
  const day = 86_400_000
  const check = (host: string, remaining: number) =>
    provider('tls').check(
      input({ host, port, warningDays: 7 }, { network, signal, now: expires - remaining }),
    )
  const connect = (host: string) =>
    provider('websocket').check(input({ url: `wss://${host}:${port}/` }, { network, signal }))
  const previous = getCACertificates()
  try {
    await expect(request('fixture.test')).rejects.toThrow(/^((?!fixture|private).)*$/)
    await expect(check('fixture.test', 28 * day)).resolves.toMatchObject({ ok: false })
    setDefaultCACertificates([cert])
    await expect(request('fixture.test')).resolves.toMatchObject({ status: 200, body: 'verified' })
    await expect(request('wrong.test')).rejects.toThrow(/^((?!wrong|private).)*$/)
    await expect(check('wrong.test', 28 * day)).resolves.toMatchObject({ ok: false })
    await expect(check('fixture.test', 28 * day)).resolves.toMatchObject({
      ok: true,
      certificateDays: 28,
    })
    await expect(check('fixture.test', 7 * day)).resolves.toMatchObject({
      ok: true,
      degraded: true,
      certificateDays: 7,
    })
    await expect(check('fixture.test', 0)).resolves.toMatchObject({ ok: false, certificateDays: 0 })
    await expect(connect('fixture.test')).resolves.toMatchObject({ ok: true })
    await expect(connect('wrong.test')).resolves.toMatchObject({ ok: false })
    expect(hosts).toEqual([`fixture.test:${port}`])
    expect(names).toEqual(new Set(['fixture.test']))
  } finally {
    setDefaultCACertificates(previous)
    ws.close()
  }
})
