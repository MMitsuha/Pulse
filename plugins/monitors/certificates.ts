import type { Context } from 'cordis'
import {
  compareCertificateExpiry,
  type CertificateBand,
  type CertificateOverview,
  type CertificateSummary,
  type MonitorSettings,
  type Status,
} from '@pulse/types'

const day = 86_400_000

interface CertificateRow {
  id: string
  name: string
  definition: string
  status: Status
  paused: number
  window_end: number | null
  failures: number
  checked_at: number | null
  ok: number | null
  observed_at: number | null
  certificate_days: number | null
  expired: number
  superseded: number
}

function expiryBand(days: number | null, expired: boolean): CertificateBand {
  if (expired || (days !== null && days < 0)) return 'expired'
  if (days === null) return 'unknown'
  if (days <= 7) return '7d'
  if (days <= 14) return '14d'
  if (days <= 30) return '30d'
  return 'later'
}

function summarize(row: CertificateRow, now: number, enabled: boolean): CertificateSummary {
  const { group, intervalSec } = JSON.parse(row.definition) as MonitorSettings
  const age = row.observed_at === null ? 0 : now - row.observed_at
  const days = row.certificate_days === null ? null : row.certificate_days - Math.floor(age / day)
  const confirmedExpired = !!row.expired || (row.certificate_days !== null && row.certificate_days < 0)
  // The scheduler may not yet have entered or exited a window, or may have
  // missed it entirely. Pre-window observations stay stale until a new check.
  const afterCheck =
    row.window_end !== null && (row.checked_at === null || row.window_end > row.checked_at)
  const status = row.paused
    ? 'PAUSED'
    : row.window_end !== null && row.window_end > now
      ? 'MAINTENANCE'
      : afterCheck || row.status === 'MAINTENANCE'
        ? 'PENDING'
        : row.status
  return {
    id: row.id,
    name: row.name,
    group,
    status,
    checkedAt: row.checked_at,
    checkOk: row.ok === null ? null : !!row.ok,
    observedAt: row.observed_at,
    certificateDays: row.certificate_days,
    remainingDays: days,
    band: expiryBand(days, confirmedExpired),
    confirmedExpired,
    stale:
      row.observed_at !== null &&
      (!enabled ||
        !!row.superseded ||
        afterCheck ||
        status === 'PAUSED' ||
        (status === 'PENDING' && !row.failures) ||
        age > Math.max(300_000, intervalSec * 3000)),
  }
}

// Probe changes advance authorized_at and reset checked_at. Keep same-millisecond
// first checks only when they can be attributed to this probe unambiguously.
const currentProbe = `r.monitor_id=m.id AND r.at>=m.authorized_at AND r.at<=?
  AND (r.at>m.authorized_at OR m.revision=1 OR
       (m.checked_at=m.authorized_at AND NOT EXISTS (
          SELECT 1 FROM monitor_results other
          WHERE other.monitor_id=m.id AND other.at=r.at AND other.id<>r.id)))`

export function certificateRoutes(ctx: Context) {
  const { api, db, providers } = ctx
  api.route(ctx, 'GET', '/certificates', 'read', async (): Promise<CertificateOverview> => {
    const asOf = Date.now()
    // Seek independently into results_by_monitor. Handshake failures may have
    // neither a day count nor an expiry diagnosis, even for many checks in a row.
    const rows = await db.all<CertificateRow>(
      `SELECT m.id,m.name,m.definition,m.failures,m.status,m.paused,
         (SELECT MAX(w.ends_at) FROM maintenance_windows w
          WHERE w.monitor_id=m.id AND w.starts_at<=?) AS window_end,
         latest.at AS checked_at,latest.ok,cert.at AS observed_at,cert.certificate_days,
         CASE WHEN cert.ok=0 AND cert.message='Certificate expired' THEN 1 ELSE 0 END AS expired,
         CASE WHEN latest.id<>cert.id THEN 1 ELSE 0 END AS superseded
       FROM monitors m
       LEFT JOIN monitor_results latest ON latest.id=(
         SELECT r.id FROM monitor_results r WHERE ${currentProbe}
         ORDER BY r.at DESC,r.id DESC LIMIT 1)
       LEFT JOIN monitor_results cert ON cert.id=(
         SELECT r.id FROM monitor_results r WHERE ${currentProbe}
           AND (r.certificate_days IS NOT NULL OR (r.ok=0 AND r.message='Certificate expired'))
         ORDER BY r.at DESC,r.id DESC LIMIT 1)
       WHERE m.provider='tls'`,
      [asOf, asOf, asOf],
    )
    const enabled = providers.monitors.has('tls')
    const certificates = rows.map((row) => summarize(row, asOf, enabled))
    return { asOf, certificates: certificates.sort(compareCertificateExpiry) }
  })
}
