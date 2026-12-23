import { it, expect } from 'vitest'
import { checksCsv } from '../packages/web/src/lib/checks-csv'
import type { Sample } from '../packages/types/src'
const row: Sample = {
  id: 'not-in-export',
  at: 0,
  ok: false,
  status: 'PENDING',
  attempts: 2,
  latencyMs: 0,
  message: '失败,"timeout"\nretry',
  code: null,
  certificateDays: -1,
}
it('exports UTF-8 checks in UTC with commas, newlines, Unicode, nulls and numeric cells intact', () => {
  const csv = checksCsv([row])
  expect(csv).toContain('\ufeffchecked_at_utc,result,service_status')
  expect(csv).toContain(
    '"1970-01-01T00:00:00.000Z","failed","PENDING",0,2,,-1,"失败,""timeout""\nretry"\r\n',
  )
  expect(csv).not.toContain(row.id)
})
it.each(['=1+1', ' +1', '-5', '\t@value'])('keeps text cells literal for %s', (message) => {
  const csv = checksCsv([{ ...row, message }])
  expect(csv).toContain('"\'' + message + '"')
})
