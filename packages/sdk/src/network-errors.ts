/** Persist only bounded categories. Never copy native messages, hostnames or request data. */
const socketFailures: Record<string, ConstructorParameters<typeof NetworkError>[0]> = {
  ENOTFOUND: 'Name resolution failed',
  EAI_AGAIN: 'DNS temporarily unavailable',
  EAI_FAIL: 'Name resolution failed',
  ECONNREFUSED: 'Connection refused',
  ECONNRESET: 'Connection reset',
  EPIPE: 'Connection reset',
  EHOSTUNREACH: 'Network unreachable',
  ENETUNREACH: 'Network unreachable',
  EADDRNOTAVAIL: 'Network unreachable',
  ETIMEDOUT: 'Check timed out',
  CERT_HAS_EXPIRED: 'Certificate expired',
  ERR_TLS_CERT_ALTNAME_INVALID: 'Certificate hostname mismatch',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'Certificate not trusted',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'Certificate not trusted',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'Certificate not trusted',
  SELF_SIGNED_CERT_IN_CHAIN: 'Certificate not trusted',
  ERR_SSL_WRONG_VERSION_NUMBER: 'TLS negotiation failed',
  EPROTO: 'TLS negotiation failed',
}
export class NetworkError extends Error {
  constructor(
    message:
      | 'Invalid address'
      | 'Destination not permitted'
      | 'Local destination not allowed'
      | 'Reserved address blocked'
      | 'No address available'
      | 'Network operation failed'
      | 'Invalid request headers'
      | 'Response too large'
      | 'Incomplete response'
      | 'Invalid request'
      | 'Unexpected protocol upgrade'
      | 'Name resolution failed'
      | 'DNS temporarily unavailable'
      | 'Connection refused'
      | 'Connection reset'
      | 'Network unreachable'
      | 'Check timed out'
      | 'Certificate expired'
      | 'Certificate hostname mismatch'
      | 'Certificate not trusted'
      | 'TLS negotiation failed',
  ) {
    super(message)
  }
}

export function networkFailure(error: unknown): NetworkError | undefined {
  if (error instanceof NetworkError) return error
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code !== 'string' || !Object.hasOwn(socketFailures, code)) return
  return new NetworkError(socketFailures[code])
}
