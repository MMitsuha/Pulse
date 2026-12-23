import { z } from 'zod'
import type { Bind } from '@pulse/sdk'
import { Problem } from '@pulse/sdk'

const sources = {
  results: { time: 'at', id: 'id', limit: 150, max: 2000 },
  incidents: { time: 'i.started_at', id: 'i.id', limit: 200, max: 500 },
  deliveries: { time: 'created_at', id: 'id', limit: 200, max: 200 },
} as const
const durations = { '1h': 3600000, '24h': 86400000, '7d': 604800000, '30d': 2592000000 }
const timestamp = z
  .string()
  .regex(/^\d{1,16}$/)
  .transform(Number)
  .pipe(z.number().int().min(0).max(8640000000000000))
const windowSchema = z.object({
  from: timestamp.optional(),
  to: timestamp.optional(),
  range: z.enum(['1h', '24h', '7d', '30d']).optional(),
  before: z
    .string()
    .regex(/^\d{1,16}:[\w-]{1,128}$/)
    .optional(),
})

/** Each page resumes strictly before its last (time, id) pair. New samples
 * arriving above the cursor do not shift previously read rows into the next page. */
export function historyQuery(query: URLSearchParams, source: keyof typeof sources) {
  const columns = sources[source]
  const parsed = windowSchema.parse(Object.fromEntries(query))
  const limit = z.coerce
    .number()
    .int()
    .min(1)
    .max(columns.max)
    .parse(query.get('limit') ?? columns.limit)
  const conditions: string[] = []
  const params: Bind[] = []
  if (parsed.range && (parsed.from !== undefined || parsed.to !== undefined))
    throw new Problem(400, 'invalid_window')
  const now = Date.now()
  const from = parsed.range ? now - durations[parsed.range] : parsed.from
  const to = parsed.range ? now + 1 : parsed.to
  if (from !== undefined && to !== undefined && from >= to) throw new Problem(400, 'invalid_window')
  if (from !== undefined) {
    conditions.push(columns.time + '>=?')
    params.push(from)
  }
  if (to !== undefined) {
    conditions.push(columns.time + '<?')
    params.push(to)
  }
  if (parsed.before) {
    const [at, id] = parsed.before.split(':')
    conditions.push('(' + columns.time + ',' + columns.id + ') < (?,?)')
    params.push(timestamp.parse(at), id)
  }
  return { conditions, params, limit }
}
