import { expect, it } from 'vitest'
import type { MonthlyReport } from '../packages/types/src/reports'
import { reportCsv } from '../packages/web/src/lib/reports-csv'

const overall = {
  samples: 1,
  successes: 0,
  uptime: 0,
  metTarget: false,
  incidents: 1,
  downtimeMs: 90_000,
  budgetMs: 86_400,
  remainingMs: -3600,
}
const report: MonthlyReport = {
  month: '2027-01',
  target: 99.9,
  from: Date.UTC(2027, 0, 1),
  to: Date.UTC(2027, 0, 2),
  inProgress: true,
  retentionLimited: false,
  overall,
  services: [
    { monitorId: 'id', name: '=SUM(1,2)"服务"\nA', ...overall },
    {
      monitorId: 'empty',
      name: 'Queue',
      samples: 0,
      successes: 0,
      uptime: null,
      metTarget: null,
      incidents: 0,
      downtimeMs: 0,
      budgetMs: null,
      remainingMs: null,
    },
  ],
}

it('exports both scopes with UTC cutoffs, signed budgets, zero uptime and empty missing measurements', () => {
  const csv = reportCsv(report)
  expect(csv).toMatch(/^\ufeffscope,/)
  expect(csv).toContain(
    '"overall",,,"2027-01","2027-01-01T00:00:00.000Z","2027-01-02T00:00:00.000Z",true,false,99.9,1,0,0,false,1,90000,86400,-3600\r\n',
  )
  expect(csv).toContain('"service","empty","Queue"')
  expect(csv).toContain('99.9,0,0,,,0,0,,\r\n')
})

it('preserves commas, quotes and newlines while escaping spreadsheet formulas in monitor names', () => {
  expect(reportCsv(report)).toContain('"service","id","\'=SUM(1,2)""服务""\nA"')
})
