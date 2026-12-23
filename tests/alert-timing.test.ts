import { describe, expect, it } from 'vitest'
import { audibleAt } from '../plugins/alert/timing'
import { render } from '../packages/server/src/render'
import type { TemplateVars } from '../packages/types/src'
describe('notification timing', () => {
  it('supports crossing midnight, offsets and one-off silences with exclusive ends', () => {
    const q = { quiet: { start: '22:00', end: '07:00', offsetMin: 480 }, silenceUntil: null }
    const base = Date.UTC(2026, 0, 1),
      hr = 3600000
    expect(audibleAt(q, base + 14 * hr - 1)).toBe(base + 14 * hr - 1)
    expect(audibleAt(q, base + 14 * hr)).toBe(base + 23 * hr)
    expect(audibleAt(q, base + 22 * hr + 500)).toBe(base + 23 * hr)
    expect(audibleAt(q, base + 23 * hr)).toBe(base + 23 * hr)
    expect(audibleAt({ ...q, silenceUntil: base + 15 * hr }, base)).toBe(base + 23 * hr)
  })
  it('renders variables once and rejects executable or unknown expressions', () => {
    const vars: TemplateVars = {
      'monitor.name': '{{severity}}',
      'incident.id': 'one',
      'incident.duration': '5m 1s',
      'incident.startedAt': '2026-01-01',
      status: 'UP',
      severity: 'Critical',
      kind: 'recovery',
      message: 'ok',
      failures: '3',
    }
    const template = {
      name: 'Test',
      title: '{{monitor.name}}',
      body: '{{status}} · {{ incident.duration }}',
      format: 'text' as const,
    }
    expect(render(template, vars)).toEqual({ title: '{{severity}}', body: 'UP · 5m 1s', format: 'text' })
    expect(() => render({ ...template, body: '{{run()}}' }, vars)).toThrow()
    expect(() => render({ ...template, body: '{{unknown}}' }, vars)).toThrow()
  })
})
