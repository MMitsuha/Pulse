import { z } from 'zod'
import { historyQuery } from '@pulse/server'
import type { Query } from '@pulse/sdk'
import { deliveryKinds, deliveryStatuses } from '@pulse/types'
import type { DeliveryRow } from './store'

export function listDeliveries(db: Query, query: URLSearchParams) {
  const { conditions, params, limit } = historyQuery(query, 'deliveries')
  const key = z.string().max(128).optional()
  const { monitorId, incidentId, channelId, kind, status } = z
    .object({
      monitorId: key,
      incidentId: key,
      channelId: key,
      kind: z.enum(deliveryKinds).optional(),
      status: z.enum(deliveryStatuses).optional(),
    })
    .parse(Object.fromEntries(query))
  if (kind) {
    conditions.push('kind=?')
    params.push(kind)
  }
  if (status) {
    conditions.push('status=?')
    params.push(status)
  }
  if (channelId) {
    conditions.push('channel_id=?')
    params.push(channelId)
  }
  if (monitorId || incidentId) {
    const terms: string[] = []
    if (monitorId) {
      terms.push('monitor_id=?')
      params.push(monitorId)
    }
    if (incidentId) {
      terms.push('incident_id=?')
      params.push(incidentId)
    }
    conditions.push('id IN (SELECT delivery_id FROM delivery_sources WHERE ' + terms.join(' AND ') + ')')
  }
  const where = conditions.length ? ' WHERE ' + conditions.join(' AND ') : ''
  return db.all<DeliveryRow>(
    'SELECT * FROM deliveries' + where + ' ORDER BY created_at DESC,id DESC LIMIT ?',
    [...params, limit],
  )
}
