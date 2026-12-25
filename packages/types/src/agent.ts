import { z } from 'zod'
const label = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[^\p{Cc}]+$/u)
const percent = z.number().min(0).max(100)
const amount = z.number().nonnegative()
export const hostSchema = z.strictObject({
  hostname: label,
  platform: label,
  uptimeSec: amount,
  cpu: percent,
  memory: percent,
  release: label.optional(),
  cores: amount.optional(),
  load: z.array(amount).max(3).optional(),
  memoryBytes: amount.optional(),
  swap: percent.optional(),
  temperature: z.number().optional(),
  rxBytes: amount.optional(),
  txBytes: amount.optional(),
  diskRead: amount.optional(),
  diskWrite: amount.optional(),
  disks: z
    .array(z.strictObject({ mount: label, used: percent, bytes: amount, inodes: percent.optional() }))
    .max(32)
    .optional(),
})
export type HostStats = z.infer<typeof hostSchema>
export const resourceSchema = z.strictObject({
  key: label,
  kind: z.enum(['docker', 'k8s', 'systemd']),
  name: label,
  status: z.enum(['UP', 'DOWN', 'DEGRADED', 'PENDING']),
  detail: z.string().max(500),
  discover: z.boolean().optional(),
  group: label.max(80).optional(),
  intervalSec: z.number().int().min(5).max(86400).optional(),
  cpu: amount.optional(),
  memoryBytes: amount.optional(),
  rxBytes: amount.optional(),
  txBytes: amount.optional(),
  restarts: amount.optional(),
  startedAt: amount.optional(),
  exitCode: z.number().int().optional(),
  linger: z.boolean().optional(),
  enabled: z.boolean().optional(),
})
export type Resource = z.infer<typeof resourceSchema>
export const snapshotSchema = z
  .strictObject({
    host: hostSchema,
    resources: z.array(resourceSchema).max(3000),
    errors: z.array(label).max(100).optional(),
  })
  .refine((s) => new Set(s.resources.map((r) => r.key)).size === s.resources.length)
export type AgentSnapshot = z.infer<typeof snapshotSchema>
export interface Agent {
  id: string
  name: string
  intervalSec: number
  autoSync: boolean
  reportedAt: number | null
  online: boolean
  snapshot: AgentSnapshot | null
  bindings: Record<string, string>
  events: { at: number; name: string; change: string }[]
}
