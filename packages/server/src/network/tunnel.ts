import http from 'node:http'
import https from 'node:https'
import { isIP, type Socket } from 'node:net'
import { checkServerIdentity } from 'node:tls'
import { NetworkError } from '@pulse/sdk'
import { createResolver, hostname } from './policy'

// CONNECT uses an approved numeric address, never a hostname that the proxy
// could resolve again. The proxy gets neither destination headers nor paths.
export async function openTunnel(
  proxy: string,
  address: string,
  port: number,
  signal: AbortSignal,
  allowedHosts: string[],
  allowPrivate: boolean,
) {
  const url = new URL(proxy)
  const host = hostname(url.hostname)
  const resolve = createResolver(allowPrivate ? [...allowedHosts, host] : allowedHosts)
  const pin = await resolve(host, signal)
  signal.throwIfAborted()
  const secure = url.protocol === 'https:'
  const authority = (isIP(address) === 6 ? '[' + address + ']' : address) + ':' + port
  const headers: Record<string, string> = { host: authority }
  if (secure && (url.username || url.password)) {
    const auth = decodeURIComponent(url.username) + ':' + decodeURIComponent(url.password)
    headers['proxy-authorization'] = 'Basic ' + Buffer.from(auth).toString('base64')
  }
  return new Promise<Socket>((accept, reject) => {
    const req = (secure ? https : http).request({
      hostname: pin.address,
      family: pin.family,
      port: url.port || (secure ? 443 : 80),
      method: 'CONNECT',
      path: authority,
      headers,
      agent: false,
      signal,
      servername: isIP(host) ? '' : host,
      rejectUnauthorized: true,
      checkServerIdentity: (_, cert) => checkServerIdentity(host, cert),
    } as https.RequestOptions)
    req.on('error', reject)
    req.once('connect', (res, socket, head) => {
      if (res.statusCode !== 200 || signal.aborted) {
        socket.destroy()
        reject(new NetworkError('Network operation failed'))
        return
      }
      // A server-first protocol (SMTP STARTTLS) can greet in the same
      // packet as the proxy response. Return those bytes to the stream.
      if (head.length) socket.unshift(head)
      accept(socket)
    })
    req.end()
  })
}
