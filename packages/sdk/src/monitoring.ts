import type {
  MonitorEvent,
  History,
  Period,
  MonitorSettings,
  Status,
  Maintenance,
  Config,
} from '@pulse/types'
import type { Query } from './services'
import type { CheckResult } from './providers'

export interface Journal {
  append(q: Query, event: MonitorEvent): Promise<void>
}
export interface Metrics {
  record(q: Query, monitorId: string, at: number, result: CheckResult): Promise<void>
  ratios(q: Query, id?: string): Promise<Map<string, number>>
  history(period: Period, id?: string, now?: number): Promise<History>
  purge(now?: number, retentionDays?: number): Promise<void>
}
export interface ScheduledMonitor extends MonitorSettings {
  id: string
  provider: string
  config: Config
  createdAt: number
  lastHeartbeatAt: number | null
  status: Status
  leaseId: string
  revision: number
  claimedAt: number
  windows: Maintenance[]
}
export interface MonitorService {
  claim(limit: number, now: number): Promise<ScheduledMonitor[]>
  finish(job: ScheduledMonitor, result: CheckResult, attempts: number, at: number): Promise<boolean>
  release(job: ScheduledMonitor, due: number): Promise<void>
}
export interface Scheduler {
  wake(): void
  running(): number
}
declare module 'cordis' {
  interface Context {
    journal: Journal
    metrics: Metrics
    monitors: MonitorService
    scheduler: Scheduler
  }
}
