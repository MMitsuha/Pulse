import { z } from 'zod'
import type { Status } from './monitor'

export const statusHistoryDays = 30
export const statusLogoBytes = 128 * 1024
export const statusLogoMaxSide = 1024
export const statusLogoPrefix = 'data:image/png;base64,'
export const statusServiceLimit = 100
export const statusNoticeLimit = 50

export const statusLabelMaxLength = 100
const label = z.string().trim().min(1).max(statusLabelMaxLength)
const timestamp = z.number().int().nonnegative().max(8640000000000000)

export const statusSlugMaxLength = 64
export const statusSlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(statusSlugMaxLength)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)

// Public labels are always explicit. The monitor ID is only used for private lookups.
const serviceSchema = z.object({
  monitorId: z.string().uuid(),
  name: label,
  group: label,
})

const noticeSchema = z
  .object({
    kind: z.enum(['incident', 'maintenance']),
    title: label,
    body: z.string().trim().max(2000).default(''),
    startsAt: timestamp,
    endsAt: timestamp.nullable().default(null),
  })
  .refine(
    (notice) => (notice.endsAt === null ? notice.kind === 'incident' : notice.endsAt > notice.startsAt),
    { path: ['endsAt'], message: 'invalid_window' },
  )

export const statusPageSchema = z.object({
  slug: statusSlugSchema,
  // Both database drivers must be able to round-trip the title as UTF-8 text.
  title: label.refine((value) => !value.includes('\0') && !/\p{Surrogate}/u.test(value)),
  description: z.string().trim().max(500).default(''),
  published: z.boolean().default(false),
  themeColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#0d9488'),
  logo: z
    .string()
    .max(statusLogoPrefix.length + 4 * Math.ceil(statusLogoBytes / 3))
    .refine((logo) => !logo || logo.startsWith(statusLogoPrefix))
    .default(''),
  services: z
    .array(serviceSchema)
    .max(statusServiceLimit)
    .default([])
    .refine(
      (services) => new Set(services.map((service) => service.monitorId)).size === services.length,
      { message: 'duplicate_monitor' },
    ),
  notices: z.array(noticeSchema).max(statusNoticeLimit).default([]),
})
export type StatusPageInput = z.infer<typeof statusPageSchema>
export type StatusNotice = z.infer<typeof noticeSchema>
export interface StatusPage extends StatusPageInput {
  id: string
  updatedAt: number
}

export interface PublicService {
  name: string
  status: Status
  uptime: number | null
  history: Array<{ at: number; uptime: number | null }>
  maintenance: Array<{ startsAt: number; endsAt: number }>
  incidents: Array<{ startsAt: number; endsAt: number | null }>
}
export interface PublicStatusPage {
  title: string
  description: string
  themeColor: string
  logo: string
  groups: Array<{ name: string; services: PublicService[] }>
  notices: StatusNotice[]
  asOf: number
}
