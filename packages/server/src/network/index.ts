import { openTunnel } from './tunnel'
import { maxCheckTimeoutMs, type ChannelNetwork } from '@pulse/types'
import http, { type IncomingMessage } from 'node:http'
import https from 'node:https'
import { isIP } from 'node:net'
import { checkServerIdentity, connect as connectTls } from 'node:tls'
import { NetworkError, networkFailure, type Network } from '@pulse/sdk'
import { createResolver, hostname } from './policy'

const maxBody = 1024 * 1024
const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])
const controlledHeaders = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'expect',
  'te',
  'trailer',
  'proxy-connection',
  'proxy-authorization',
])
type RequestOptions = Parameters<Network['request']>[1]
type Response = Awaited<ReturnType<Network['request']>>

async function bounded<T>(signal: AbortSignal, run: (active: AbortSignal) => Promise<T>): Promise<T> {
  const timeout = AbortSignal.timeout(maxCheckTimeoutMs)
  const active = AbortSignal.any([signal, timeout])
  try {
    active.throwIfAborted()
    return await run(active)
  } catch (error) {
    if (active.aborted) {
      if (timeout.aborted || signal.reason?.name === 'TimeoutError') {
        throw new DOMException('Network operation timed out', 'TimeoutError')
      }
      throw new DOMException('Network operation cancelled', 'AbortError')
    }
    throw networkFailure(error) ?? new NetworkError('Network operation failed')
  }
}

function requestHeaders(url: URL, { headers, body }: RequestOptions) {
  const result: Record<string, string> = Object.create(null)
  result.host = url.host
  let size = 0
  for (const [key, value] of Object.entries(headers ?? {})) {
    const name = key.toLowerCase()
    http.validateHeaderName(key)
    http.validateHeaderValue(key, value)
    size += key.length + value.length + 4
    if (
      typeof value !== 'string' ||
      controlledHeaders.has(name) ||
      Object.hasOwn(result, name) ||
      size > 16_384
    ) {
      throw new NetworkError('Invalid request headers')
    }
    result[name] = value
  }
  if (body !== undefined) result['content-length'] = String(Buffer.byteLength(body))
  return result
}

async function readResponse(
  response: IncomingMessage,
  limit: number,
  phase?: RequestOptions['phase'],
): Promise<Response> {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of response) {
    length += chunk.length
    if (phase) phase.bytes = length
    if (length > limit) throw new NetworkError('Response too large')
    chunks.push(chunk)
  }
  if (!response.complete || !response.statusCode) throw new NetworkError('Incomplete response')
  const headers = Object.fromEntries(
    Object.entries(response.headers).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.join(', ') : value,
    ]),
  )
  return { status: response.statusCode, headers, body: Buffer.concat(chunks).toString('utf8') }
}

export function createNetwork(
  allowedHosts: string[] = [],
  options: { reservedHost?: string | string[]; channel?: { host: string; policy: ChannelNetwork } } = {},
): Network {
  const resolve = createResolver(allowedHosts, options.reservedHost, options.channel)
  const policy = options.channel?.policy
  return {
    resolve: (host, signal) => bounded(signal, (active) => resolve(host, active)),
    request: (source, options) =>
      bounded(options.signal, async (signal) => {
        if (
          !/^https?:\/\/[^/?#]/i.test(source) ||
          /[\p{Cc}\s\\#]/u.test(source) ||
          source.length > 8192
        ) {
          throw new NetworkError('Invalid request')
        }
        const url = new URL(source)
        const secure = url.protocol === 'https:'
        const method = (options.method ?? 'GET').toUpperCase()
        const { body, maxBytes = maxBody } = options
        if (
          url.href.length > 8192 ||
          url.username ||
          url.password ||
          url.port === '0' ||
          !methods.has(method) ||
          !Number.isSafeInteger(maxBytes) ||
          maxBytes < 0 ||
          (body && (method === 'GET' || method === 'HEAD' || Buffer.byteLength(body) > maxBody))
        )
          throw new NetworkError('Invalid request')
        const headers = requestHeaders(url, options)
        const name = hostname(url.hostname)
        const { phase } = options
        let tick = performance.now()
        const lap = () => {
          const now = performance.now(),
            ms = now - tick
          tick = now
          return Math.round(ms * 100) / 100
        }
        const pin = await resolve(name, signal)
        if (phase) {
          phase.dnsMs = lap()
          phase.address = pin.address
        }
        signal.throwIfAborted()
        // A fresh connection to the approved IP avoids a second lookup and pooled sockets.
        // HTTP routing, SNI and certificate verification still use the original authority.
        const transport = secure ? https : http
        const settings: https.RequestOptions = {
          hostname: pin.address,
          family: pin.family,
          port: url.port || (secure ? 443 : 80),
          path: url.pathname + url.search,
          method,
          headers,
          agent: false,
          signal,
          servername: isIP(name) ? '' : name,
          rejectUnauthorized: true,
          ...(policy?.caPem ? { ca: policy.caPem } : {}),
          checkServerIdentity: (_, cert) => checkServerIdentity(name, cert),
          maxHeaderSize: 16_384,
        }
        const tunnel = policy?.proxyUrl
          ? await openTunnel(
              policy.proxyUrl,
              pin.address,
              Number(settings.port),
              signal,
              allowedHosts,
              !!policy.allowPrivate,
            )
          : undefined
        try {
          if (tunnel) {
            signal.throwIfAborted()
            delete settings.agent
            settings.createConnection = () =>
              secure
                ? connectTls({
                    socket: tunnel,
                    host: name,
                    servername: settings.servername,
                    ca: settings.ca,
                    rejectUnauthorized: true,
                    checkServerIdentity: (_, cert) => checkServerIdentity(name, cert),
                  })
                : tunnel
          }
          return await new Promise<Response>((accept, reject) => {
            const request = transport.request(settings, (response) => {
              if (phase) {
                phase.ttfbMs = lap()
                phase.code = response.statusCode
                phase.protocol = 'HTTP/' + response.httpVersion
              }
              void readResponse(response, Math.min(maxBytes, maxBody), phase).then((data) => {
                if (phase) phase.downloadMs = lap()
                accept(data)
              }, reject)
            })
            if (phase)
              request.once('socket', (socket) => {
                socket.once('connect', () => {
                  phase.tcpMs = lap()
                })
                if (secure)
                  socket.once('secureConnect', () => {
                    phase.tlsMs = lap()
                  })
              })
            request.on('error', reject)
            request.once('upgrade', (_response, socket) => {
              socket.destroy()
              reject(new NetworkError('Unexpected protocol upgrade'))
            })
            request.end(body)
          })
        } finally {
          tunnel?.destroy()
        }
      }),
  }
}
