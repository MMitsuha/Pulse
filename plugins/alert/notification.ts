import type { Issue, Query } from '@pulse/sdk'
import type { NotificationLanguage, TemplateVars } from '@pulse/types'

export async function notificationDetails(
  q: Query,
  { incident: i, monitor, flappingSince }: Issue,
  language?: NotificationLanguage,
): Promise<NonNullable<TemplateVars['builtIn']>> {
  // A delayed recovery must describe this incident's last abnormal check, never a later probe.
  const sample =
    i.lastStatus === 'DEGRADED' || i.message === 'Unexpected HTTP status'
      ? await q.one<{ latency_ms: number; code: number | null; certificate_days: number | null }>(
          `SELECT latency_ms,code,certificate_days FROM monitor_results
           WHERE monitor_id=? AND at BETWEEN ? AND ? AND status=? AND message=?
           ORDER BY at DESC,id DESC LIMIT 1`,
          [i.monitorId, i.startedAt, i.updatedAt, i.lastStatus, i.message],
        )
      : undefined
  return {
    language,
    flapping: flappingSince != null,
    firstFailureAt:
      i.firstFailureAt != null && i.firstFailureAt < i.startedAt
        ? new Date(i.firstFailureAt).toISOString()
        : undefined,
    lastStatus: i.lastStatus,
    reason: i.message,
    endedAt: i.endedAt === null ? undefined : new Date(i.endedAt).toISOString(),
    latencyMs: sample?.latency_ms,
    responseThresholdMs: monitor.responseThresholdMs,
    code: sample?.code ?? undefined,
    certificateDays: sample?.certificate_days ?? undefined,
  }
}
