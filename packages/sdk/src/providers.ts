import type { Config, ProviderInfo, Capability } from '@pulse/types'
import type { Context } from 'cordis'

export interface Network {
  /** Per-channel trust anchor for SMTP. HTTPS is handled by request(). */
  readonly caPem?: string
  /** Connect through an explicit proxy to a previously approved IP. */
  tunnel?: (address: string, port: number, signal: AbortSignal) => Promise<import('node:net').Socket>
  /** Resolve and approve every answer, then pin the address until connection. */
  resolve(hostname: string, signal: AbortSignal): Promise<{ address: string; family: 4 | 6 }>
  /** No redirects. Bounded response. Resolution pinned and host/SNI preserved. */
  request(
    url: string,
    options: {
      phase?: import('@pulse/types').HttpPhase
      signal: AbortSignal
      method?: string
      headers?: Record<string, string>
      body?: string
      maxBytes?: number
    },
  ): Promise<{ status: number; body: string; headers: Record<string, string | undefined> }>
}
export interface CheckInput {
  trace?: import('@pulse/types').HttpPhase[]
  monitorId?: string
  config: Config
  signal: AbortSignal
  network: Network
  now: number
  lastHeartbeatAt: number | null
  createdAt: number
  intervalSec: number
}
export interface CheckResult {
  trace?: import('@pulse/types').HttpPhase[]
  ok: boolean
  degraded?: boolean
  message: string
  latencyMs?: number
  code?: number
  certificateDays?: number
  /** An absolute expiry for checks with a known next deadline, such as push monitors. */
  nextCheckAt?: number
}
export interface MonitorProvider extends ProviderInfo {
  /** Return validated normalized configuration, or throw a safe error. */
  validate(config: Config): Config
  check(input: CheckInput): Promise<CheckResult>
}
export interface NotificationMessage {
  title: string
  body: string
  idempotencyKey: string
  severity: 'Info' | 'Warning' | 'Critical'
  format: 'text' | 'markdown'
}
export interface SendInput {
  telegram?: {
    incidentId: string
    monitorId: string
    language?: 'zh' | 'en'
    closed: boolean
    recovered?: boolean
    messageId?: number
    messageIds?: number[]
    record: (messageId: number) => void
    remove?: (messageId: number) => void
  }
  config: Config
  signal: AbortSignal
  network: Network
  message: NotificationMessage
}
export interface NotifierProvider extends ProviderInfo {
  capabilities: Capability[]
  validate(config: Config): Config
  send(input: SendInput): Promise<void>
}
export interface ProviderRegistry {
  inFlight: Set<string>
  monitors: Map<string, MonitorProvider & { lifecycle?: AbortSignal }>
  notifiers: Map<string, NotifierProvider & { lifecycle?: AbortSignal }>
  registerMonitor(ctx: Context, provider: MonitorProvider): void
  registerNotifier(ctx: Context, provider: NotifierProvider): void
}
