import { z } from 'zod'
import { levels, type Status, type Severity } from './monitor'
import type { Config } from './extensions'

export const incidentStates = ['open', 'acknowledged', 'resolved'] as const
export interface Incident {
  id: string
  monitorId: string
  monitorName: string
  status: (typeof incidentStates)[number]
  severity: Severity
  firstFailureAt?: number | null
  notifiedAt?: number | null
  mutedUntil?: number | null
  recoveredAt?: number | null
  detectedAt?: number
  resolvedAt?: number | null
  startedAt: number
  updatedAt: number
  endedAt: number | null
  acknowledgedAt: number | null
  acknowledgedBy: string | null
  resolvedBy: string | null
  resolution: 'recovered' | 'manual' | null
  failures: number
  message: string
  lastStatus: Status
}
export type IncidentCounts = Record<Incident['status'], number>
export const incidentNoteSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .refine((value) => !value.includes('\0') && !/\p{Surrogate}/u.test(value)),
})
export interface IncidentEntry {
  author?: string | null
  id: string
  kind: string
  at: number
  detail: string
}
const name = z.string().trim().min(1).max(120)
const id = z.string().uuid()
const channels = z
  .array(id)
  .min(1)
  .max(20)
  .transform((ids) => [...new Set(ids)])
const seconds = z.number().int().min(0).max(31536000)
const hm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
export const notificationLanguageSchema = z.enum(['en', 'zh'])
export type NotificationLanguage = z.infer<typeof notificationLanguageSchema>
export const policySchema = z
  .object({
    name,
    channelIds: channels,
    templateId: id.nullable().default(null),
    language: notificationLanguageSchema.optional(),
    recovery: z.boolean().default(true),
    repeatSec: seconds.default(0),
    cooldownSec: seconds.default(0),
    groupSec: seconds.max(3600).default(0),
    silenceUntil: z.number().int().min(0).max(8640000000000000).nullable().default(null),
    quiet: z
      .object({ start: hm, end: hm, offsetMin: z.number().int().min(-720).max(840) })
      .refine((v) => v.start !== v.end)
      .nullable()
      .default(null),
    escalations: z
      .array(z.object({ afterSec: seconds.min(1), channelIds: channels }))
      .max(12)
      .default([]),
    maxAttempts: z.number().int().min(1).max(10).default(3),
    fallbackId: id.nullable().default(null),
  })
  .refine((p) => p.escalations.every((step, i) => !i || step.afterSec > p.escalations[i - 1].afterSec), {
    path: ['escalations'],
  })
export type PolicyConfig = z.infer<typeof policySchema>
export type NotificationPolicy = PolicyConfig & { id: string }
export const ruleSchema = z.object({
  name,
  enabled: z.boolean().default(true),
  policyId: id,
  monitorIds: z.array(id).max(500).default([]),
  tags: z.array(z.string().trim().min(1).max(48)).max(30).default([]),
  severities: z
    .array(z.enum(levels))
    .min(1)
    .max(3)
    .default([...levels]),
  statuses: z
    .array(z.enum(['DOWN', 'DEGRADED']))
    .min(1)
    .max(2)
    .default(['DOWN']),
  minFailures: z.number().int().min(1).max(100).default(1),
  delaySec: seconds.default(0),
})
export type AlertRule = z.infer<typeof ruleSchema> & { id: string }
export const channelNetworkSchema = z.strictObject({
  allowPrivate: z.boolean().optional(),
  allowFakeIp: z.boolean().optional(),
  allowReserved: z.boolean().optional(),
  proxyUrl: z.string().trim().min(1).max(4096).nullable().optional(),
  caPem: z.string().trim().min(1).max(32768).nullable().optional(),
})
export type ChannelNetwork = z.infer<typeof channelNetworkSchema>
export interface ChannelNetworkView {
  allowPrivate: boolean
  allowFakeIp: boolean
  allowReserved: boolean
  hasProxy: boolean
  hasCa: boolean
}
export const channelSchema = z.object({
  name,
  provider: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  enabled: z.boolean().default(true),
  config: z.record(z.string(), z.unknown()).default({}),
  clearSecrets: z.array(z.string().max(64)).max(30).default([]),
  network: channelNetworkSchema.optional(),
})
export interface NotificationChannel {
  network?: ChannelNetworkView
  id: string
  name: string
  provider: string
  enabled: boolean
  config: Config
  configuredSecrets: string[]
}
export const templateSchema = z.object({
  name,
  title: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(8000),
  format: z.enum(['text', 'markdown']).default('text'),
})
export type NotificationTemplate = z.infer<typeof templateSchema> & { id: string }
export const notificationScenarios = [
  'down',
  'degraded',
  'reminder',
  'escalation',
  'recovery',
  'resolved',
] as const
export type NotificationScenario = (typeof notificationScenarios)[number]
export const deliveryKinds = [
  'initial',
  'reminder',
  'escalation',
  'recovery',
  'resolved',
  'test',
  'manual',
  'fallback',
] as const
export type DeliveryKind = (typeof deliveryKinds)[number]
export const deliveryStatuses = ['pending', 'sending', 'retry', 'sent', 'failed', 'cancelled'] as const
export type DeliveryStatus = (typeof deliveryStatuses)[number]
export interface Delivery {
  id: string
  channelId: string
  channelName: string
  kind: DeliveryKind
  status: DeliveryStatus
  attempts: number
  maxAttempts: number
  createdAt: number
  dueAt: number
  sentAt: number | null
  error: string | null
  parentId: string | null
  title: string
  body: string
  incidentIds: string[]
}
export interface TemplateVars {
  'monitor.name': string
  'monitor.group'?: string
  'incident.id': string
  'incident.duration': string
  'incident.firstFailureAt'?: string
  'incident.detectedAt'?: string
  'incident.startedAt': string
  status: string
  severity: string
  kind: string
  message: string
  failures: string
  /** Internal context for built-in messages. Never exposed to template expressions. */
  builtIn?: {
    language?: NotificationLanguage
    firstFailureAt?: string
    flapping?: boolean
    lastStatus: Status
    reason: string
    endedAt?: string
    latencyMs?: number
    responseThresholdMs?: number
    code?: number
    certificateDays?: number
  }
}
export const templateVariables = [
  'monitor.name',
  'monitor.group',
  'incident.id',
  'incident.duration',
  'incident.firstFailureAt',
  'incident.detectedAt',
  'incident.startedAt',
  'status',
  'severity',
  'kind',
  'message',
  'failures',
] as const
