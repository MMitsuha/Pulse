import type { Sample } from '@pulse/types'

// Escape quoted fields and keep text from being interpreted as spreadsheet formulas.
function cell(value: string | number | null) {
  if (value === null) return ''
  if (typeof value === 'number') return String(value)
  const text = /^\s*[=+@-]/u.test(value) ? "'" + value : value
  return '"' + text.replaceAll('"', '""') + '"'
}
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
  const rows = samples.map((s) =>
    [
      new Date(s.at).toISOString(),
      s.ok ? 'passed' : 'failed',
      s.status,
      s.latencyMs,
      s.attempts,
      s.code,
      s.certificateDays,
      s.message,
    ]
      .map(cell)
      .join(','),
  )
  return '\ufeff' + [headers.join(','), ...rows].join('\r\n') + '\r\n'
}
