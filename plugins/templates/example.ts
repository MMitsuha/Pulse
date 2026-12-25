import type { NotificationLanguage, NotificationScenario, TemplateVars } from '@pulse/types'

// Fixed examples keep previews reproducible and independent of live incidents and credentials.
export function example(scenario: NotificationScenario, language: NotificationLanguage): TemplateVars {
  const degraded = scenario === 'degraded'
  const kind = scenario === 'down' || degraded ? 'initial' : scenario
  const closed = kind === 'recovery' || kind === 'resolved'
  const started = Date.UTC(2026, 3, 16, 8)
  const minutes = { initial: 2, reminder: 5, escalation: 10, recovery: 12, resolved: 12 }[kind]
  const reason = degraded ? 'HTTP check passed' : 'Unexpected HTTP status'
  const lastStatus = degraded ? 'DEGRADED' : 'DOWN'
  return {
    'monitor.name': 'Checkout API',
    'monitor.group': 'Production',
    'incident.id': 'example-001',
    'incident.firstFailureAt': new Date(started).toISOString(),
    'incident.detectedAt': new Date(started).toISOString(),
    'incident.startedAt': new Date(started).toISOString(),
    'incident.duration': minutes + 'm 0s',
    severity: degraded ? 'Warning' : 'Critical',
    kind,
    status: kind === 'recovery' ? 'UP' : kind === 'resolved' ? 'RESOLVED' : lastStatus,
    failures: String(closed ? minutes : minutes + 1),
    message:
      kind === 'recovery'
        ? 'Service recovered'
        : kind === 'resolved'
          ? 'Incident manually resolved'
          : reason,
    builtIn: {
      language,
      lastStatus,
      reason,
      endedAt: closed ? new Date(started + minutes * 60000).toISOString() : undefined,
      code: degraded ? 200 : 503,
      latencyMs: degraded ? 2400 : 120,
      responseThresholdMs: 1500,
    },
  }
}
