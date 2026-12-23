import type { PulsePlugin } from '@pulse/sdk'
import { httpPlugin } from './monitor-http'
import { pingPlugin } from './monitor-ping'
import { tcpPlugin } from './monitor-tcp'
import { dnsPlugin } from './monitor-dns'
import { tlsPlugin } from './monitor-tls'
import { websocketPlugin } from './monitor-websocket'
import { heartbeatPlugin } from './monitor-heartbeat'

export const monitorPlugins: PulsePlugin[] = [
  httpPlugin,
  tcpPlugin,
  pingPlugin,
  dnsPlugin,
  tlsPlugin,
  websocketPlugin,
  heartbeatPlugin,
]
