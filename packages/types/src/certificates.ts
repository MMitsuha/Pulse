import type { Status } from './monitor'

export type CertificateBand = 'expired' | '7d' | '14d' | '30d' | 'later' | 'unknown'

export interface CertificateSummary {
  id: string
  name: string
  group: string
  status: Status
  checkedAt: number | null
  checkOk: boolean | null
  observedAt: number | null
  /** Complete days at observation. An explicit expiry failure may have no day count. */
  certificateDays: number | null
  /** Estimate at asOf, aged by full 24-hour periods since observedAt. */
  remainingDays: number | null
  band: CertificateBand
  confirmedExpired: boolean
  stale: boolean
}

export interface CertificateOverview {
  asOf: number
  certificates: CertificateSummary[]
}

/** Unknowns stay last in either direction, including failures with no usable observation. */
export function compareCertificateExpiry(
  a: CertificateSummary,
  b: CertificateSummary,
  descending = false,
) {
  const unknown = Number(a.band === 'unknown') - Number(b.band === 'unknown')
  const expired = Number(b.band === 'expired') - Number(a.band === 'expired')
  const days = (a.remainingDays ?? 0) - (b.remainingDays ?? 0)
  return (
    unknown ||
    (descending ? -1 : 1) * (expired || days) ||
    a.name.localeCompare(b.name) ||
    a.id.localeCompare(b.id)
  )
}
