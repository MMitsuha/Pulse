import { z } from 'zod'
import { monitorSchema } from './monitor'

// An explicit allow-list, also applied when reading backups. New provider
// fields, targets, grants and routing references never enter a preset by default.
export const monitorPresetSchema = monitorSchema
  .pick({
    name: true,
    provider: true,
    intervalSec: true,
    timeoutMs: true,
    retries: true,
    failureThreshold: true,
    responseThresholdMs: true,
    severity: true,
    group: true,
    tags: true,
  })
  .extend({
    config: z.object({
      method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']).optional(),
      statusCodes: z
        .string()
        .regex(/^[0-9, -]+$/)
        .max(2048)
        .optional(),
      maxRedirects: z.number().int().min(0).max(10).optional(),
      port: z.number().int().min(1).max(65535).optional(),
      count: z.number().int().optional(),
      packetSize: z.number().int().optional(),
      waitSec: z.number().int().optional(),
      graceSec: z.number().int().optional(),
      warningDays: z.number().int().optional(),
    }),
  })
export type MonitorPreset = z.infer<typeof monitorPresetSchema>
export type MonitorTemplate = MonitorPreset & { id: string }

export interface RegionalSample {
  at: number
  ok: boolean
  degraded: boolean
  latencyMs: number
  code?: number
}
export interface RegionalProbe {
  id: string
  region: string
  status: 'UP' | 'DOWN' | 'DEGRADED' | 'STALE' | 'PENDING' | 'SUSPENDED' | 'DISABLED'
  samples: RegionalSample[]
}
