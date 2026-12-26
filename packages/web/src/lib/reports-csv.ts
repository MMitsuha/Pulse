import type { MonthlyReport, ReportTotals } from '@pulse/types'
import { csv } from './csv'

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
  const from = new Date(report.from).toISOString()
  const to = new Date(report.to).toISOString()
  const row = (totals: ReportTotals, id: string | null, name: string | null) => [
    id === null ? 'overall' : 'service',
    id,
    name,
    report.month,
    from,
    to,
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
  return csv(header, [
    row(report.overall, null, null),
    ...report.services.map((service) => row(service, service.monitorId, service.name)),
  ])
}
