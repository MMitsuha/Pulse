import type { Sample } from '@pulse/types'
import { csv } from './csv'

export function checksCsv(samples: Sample[]): string {
  const headers = [
    'checked_at_utc',
    'result',
    'service_status',
    'latency_ms',
    'attempts',
    'code',
    'certificate_days',
    'message',
  ]
  const rows = samples.map((s) => [
    new Date(s.at).toISOString(),
    s.ok ? 'passed' : 'failed',
    s.status,
    s.latencyMs,
    s.attempts,
    s.code,
    s.certificateDays,
    s.message,
  ])
  return csv(headers, rows)
}
