import { z } from 'zod'
import type { Config } from './extensions'
export const states = ['UP', 'DOWN', 'DEGRADED', 'PENDING', 'PAUSED', 'MAINTENANCE'] as const
export type Status = (typeof states)[number]
export const levels = ['Info', 'Warning', 'Critical'] as const
export type Severity = (typeof levels)[number]
export const maxCheckTimeoutMs = 60_000
export const maintenanceLimit = 50
const windowTitle = z.string().trim().min(1).max(120)
export const windowSchema = z
  .object({
    title: windowTitle,
    startsAt: z.number().int().nonnegative().max(8640000000000000),
    endsAt: z.number().int().positive().max(8640000000000000),
  })
  .refine((w) => w.startsAt < w.endsAt, { message: 'invalid_window', path: ['endsAt'] })
export type Maintenance = z.infer<typeof windowSchema>
export function maintenanceAt(windows: Maintenance[], at: number) {
  let end: number | null = null
  for (const w of [...windows].sort((a, b) => a.startsAt - b.startsAt)) {
    if (w.startsAt > (end ?? at)) break
    if (w.endsAt > at) end = Math.max(end ?? 0, w.endsAt)
  }
  return end
}
const batchIds = z.array(z.string().uuid()).min(1).max(300)
export const monitorBatchSchema = z.union([
  z.object({ ids: batchIds, action: z.enum(['pause', 'resume', 'check', 'delete', 'end-maintenance']) }),
  z.object({
    ids: batchIds,
    action: z.literal('maintenance'),
    window: z.union([
      windowSchema,
      z.strictObject({ title: windowTitle, durationSec: z.number().int().min(60).max(604800) }),
    ]),
  }),
])
export type MonitorBatch = z.infer<typeof monitorBatchSchema>
export const monitorSchema = z.object({
  name: z.string().trim().min(1).max(120),
  provider: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/),
  config: z.record(z.string(), z.unknown()).default({}),
  clearSecrets: z.array(z.string().max(64)).max(30).default([]),
  authorized: z.literal(true).optional(),
  allowPrivate: z.boolean().default(false),
  allowReserved: z.boolean().default(false),
  intervalSec: z.number().int().min(5).max(86400).default(60),
  timeoutMs: z.number().int().min(100).max(maxCheckTimeoutMs).default(10000),
  retries: z.number().int().min(0).max(5).default(1),
  failureThreshold: z.number().int().min(1).max(100).default(2),
  responseThresholdMs: z.number().int().min(0).max(300000).default(0),
  tags: z
    .array(z.string().trim().min(1).max(48))
    .max(30)
    .default([])
    .transform((tags) => [...new Set(tags)]),
  group: z.string().trim().max(80).default(''),
  severity: z.enum(levels).default('Critical'),
  policyId: z.string().uuid().nullable().default(null),
  windows: z.array(windowSchema).max(maintenanceLimit).default([]),
})
export type MonitorInput = z.infer<typeof monitorSchema>
export type MonitorSettings = Omit<
  MonitorInput,
  'name' | 'provider' | 'authorized' | 'clearSecrets' | 'config' | 'windows'
>
export interface Monitor extends MonitorSettings {
  id: string
  name: string
  provider: string
  config: Config
  configuredSecrets: string[]
  status: Status
  failures: number
  latencyMs: number | null
  checkedAt: number | null
  changedAt: number
  createdAt: number
  heartbeatAt: number | null
  message: string | null
  windows: Maintenance[]
  uptime: number | null
  recent: Array<{ at: number; ok: boolean; status: Status }>
}
export interface Sample {
  id: string
  status: Status
  at: number
  ok: boolean
  latencyMs: number
  message: string
  code: number | null
  certificateDays: number | null
  attempts: number
}
export interface MetricPoint {
  at: number
  samples: number
  uptime: number | null
  latencyMs: number | null
  maxMs: number | null
}
export interface History {
  points: MetricPoint[]
  uptime: number | null
  latencyMs: number | null
  samples: number
}
export type Period = '24h' | '7d' | '30d' | '90d'
export interface OverviewData extends History {
  counts: Record<Status, number>
  total: number
}
export interface MonitorEvent {
  configuration?: boolean
  monitorId: string
  previous: Status
  status: Status
  at: number
  failures: number
  message: string
  severity: Severity
}
export interface MonitorSaved {
  id: string
  pushKey?: string
}
