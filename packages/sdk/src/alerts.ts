import type {
  NotificationTemplate,
  DeliveryKind,
  TemplateVars,
  Incident,
  MonitorSettings,
  Status,
  NotificationPolicy,
  NotificationLanguage,
  AlertRule,
} from '@pulse/types'
import type { NotificationMessage } from './providers'
import type { Query } from './services'
export interface MessageSource {
  language?: NotificationLanguage
  /** Snapshot for the automatic group line when a template did not place it explicitly. */
  monitorGroup?: string
  incidentId: string
  monitorId: string
  ruleId: string
  policyId: string
  stage: string
  sequence: number
  /** First confirmed delivery of the preceding round, when scheduling a reminder. */
  repeatFrom?: number
  batchId: string
  recipientKey: string
  status: Status
}
export type Rendered = Omit<NotificationMessage, 'idempotencyKey'>
export interface Enqueue {
  key: string
  kind: DeliveryKind
  channelId: string
  message: Rendered
  at: number
  maxAttempts: number
  fallbackId?: string | null
  source?: MessageSource
  group?: { key: string; seconds: number }
  parentId?: string
}
export interface Outbox {
  enqueue(q: Query, job: Enqueue): Promise<string>
  resend(id: string): Promise<string>
}
export interface Templates {
  render(
    template: Omit<NotificationTemplate, 'id'> | null,
    vars: TemplateVars,
  ): Omit<Rendered, 'severity'>
}
export interface Issue {
  flappingSince?: number | null
  incident: Incident
  monitor: MonitorSettings
  current: Status
}
export interface Incidents {
  drain(): Promise<void>
  load(q: Query, id: string): Promise<Issue | undefined>
}
export interface PolicyCatalog {
  load(q: Query): Promise<{ policies: Map<string, NotificationPolicy>; rules: AlertRule[] }>
  nextAllowed(q: Query, source: MessageSource, kind: DeliveryKind, now: number): Promise<number | null>
}
export interface Alerts {
  evaluate(now?: number): Promise<void>
}
export interface DeliveryWorker {
  dispatch(now?: number): Promise<void>
}
declare module 'cordis' {
  interface Context {
    incidents: Incidents
    policies: PolicyCatalog
    alerts: Alerts
    templates: Templates
    outbox: Outbox
    dispatcher: DeliveryWorker
  }
}
