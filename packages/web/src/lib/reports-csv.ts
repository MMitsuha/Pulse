import type { MonthlyReport, ReportTotals } from '@pulse/types'

function cell(value: string | number | boolean | null) {
  if (value === null) return ''
  if (typeof value !== 'string') return String(value)
  const text = /^\s*[=+@-]/u.test(value) ? "'" + value : value
  return '"' + text.replaceAll('"', '""') + '"'
}

export function reportCsv(report: MonthlyReport) {
  const header = [
    'scope',
    'monitor_id',
    'service',
    'month_utc',
    'from_utc',
    'to_utc',
    'in_progress',
    'retention_limited',
    'target_percent',
    'samples',
    'successes',
    'uptime_percent',
    'met_target',
    'incidents',
    'downtime_ms',
    'budget_ms',
    'remaining_ms',
  ]
  const row = (totals: ReportTotals, id: string | null, name: string | null) =>
    [
      id === null ? 'overall' : 'service',
      id,
      name,
      report.month,
      new Date(report.from).toISOString(),
      new Date(report.to).toISOString(),
      report.inProgress,
      report.retentionLimited,
      report.target,
      totals.samples,
      totals.successes,
      totals.uptime,
      totals.metTarget,
      totals.incidents,
      totals.downtimeMs,
      totals.budgetMs,
      totals.remainingMs,
    ]
      .map(cell)
      .join(',')
  const rows = [
    header.join(','),
    row(report.overall, null, null),
    ...report.services.map((service) => row(service, service.monitorId, service.name)),
  ]
  return '\ufeff' + rows.join('\r\n') + '\r\n'
}
