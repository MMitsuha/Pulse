import type { DeliveryKind, Status } from '@pulse/types'

export function eventVariables(kind: DeliveryKind, status: Status, message: string) {
  if (kind === 'recovery') return { kind, status: 'UP', message: 'Service recovered' }
  if (kind === 'resolved') return { kind, status: 'RESOLVED', message: 'Incident manually resolved' }
  return { kind, status, message }
}
