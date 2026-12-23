import { isIP } from 'node:net'
import { checkServerIdentity, connect } from 'node:tls'

export function connectTls(host: string, address: string, port: number) {
  return connect({
    host: address,
    port,
    servername: isIP(host) ? undefined : host,
    rejectUnauthorized: true,
    checkServerIdentity: (_, cert) => checkServerIdentity(host, cert),
  })
}
