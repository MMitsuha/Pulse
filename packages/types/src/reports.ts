export interface ReportTotals {
  samples: number
  successes: number
  uptime: number | null
  metTarget: boolean | null
  incidents: number
  downtimeMs: number
  budgetMs: number | null
  remainingMs: number | null
}

export interface ServiceReport extends ReportTotals {
  monitorId: string
  name: string
}

export interface MonthlyReport {
  month: string
  target: number
  from: number
  to: number
  inProgress: boolean
  retentionLimited: boolean
  overall: ReportTotals
  services: ServiceReport[]
}

export interface ResponsePercentiles {
  from: number
  asOf: number
  samples: number
  totalSamples: number
  firstAt: number | null
  lastAt: number | null
  p95Ms: number | null
  p99Ms: number | null
}
