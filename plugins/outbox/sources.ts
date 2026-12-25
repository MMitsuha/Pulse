import type { PolicyCatalog, Query } from '@pulse/sdk'
import type { NotificationPolicy } from '@pulse/types'
import { addSource, insert, type DeliveryRow, type Part } from './store'

export async function wakeIssue(q: Query, incidentId: string, now: number) {
  await q.run(
    `INSERT INTO alert_work(incident_id,due_at) SELECT id,? FROM incidents WHERE id=?
  ON CONFLICT(incident_id) DO UPDATE SET due_at=CASE WHEN alert_work.due_at<excluded.due_at THEN alert_work.due_at ELSE excluded.due_at END`,
    [now, incidentId],
  )
}

/** Reconcile the materialized recipient list with just the sources actually being sent.
 * A temporarily muted service must never hold up unrelated members of a group. */
export async function readyParts(
  q: Query,
  row: DeliveryRow,
  policies: PolicyCatalog,
  now: number,
  fallbackPolicies: Map<string, NotificationPolicy> | null,
) {
  const original: Part[] = JSON.parse(row.payload)
  const ready: Part[] = []
  const deferred: Array<{ part: Part; due: number }> = []
  const cancelled: Part[] = []
  for (const part of original) {
    // Dropping a withdrawn fallback must not release the failed primary's stage marker.
    if (
      row.kind === 'fallback' &&
      part.source?.policyId &&
      (part.source.stage === 'recovery' ||
        fallbackPolicies?.get(part.source.policyId)?.fallbackId !== row.channel_id)
    )
      continue
    const due =
      !part.source || part.kind === 'manual'
        ? now
        : await policies.nextAllowed(q, part.source, part.kind, now)
    if (due === null) cancelled.push(part)
    else if (due > now) deferred.push({ part, due })
    else ready.push(part)
  }
  if (deferred.length === original.length) {
    const first = Math.min(...deferred.map((item) => item.due))
    await q.run(
      "UPDATE deliveries SET status='pending',due_at=?,lease_id=NULL,lease_until=NULL WHERE id=?",
      [first, row.id],
    )
    return []
  }
  // Keep cancelled rows searchable, but never retain a deferred recipient in a
  // cancelled payload that an administrator may later choose to resend.
  const retained = ready.length
    ? ready
    : original.filter((part) => !deferred.some((item) => item.part === part))
  if (!ready.length) {
    await q.run(
      "UPDATE deliveries SET status='cancelled',error=?,payload=?,lease_id=NULL,lease_until=NULL WHERE id=?",
      ['No longer active', JSON.stringify(retained), row.id],
    )
  }
  if (retained.length !== original.length) {
    await q.run('DELETE FROM delivery_sources WHERE delivery_id=?', [row.id])
    for (const part of retained) if (part.source) await addSource(q, row.id, part.source)
    for (const { part, due } of deferred) {
      const id = await insert(
        q,
        {
          key: 'deferred:' + row.id + ':' + part.source!.incidentId,
          kind: row.kind,
          channelId: row.channel_id,
          parentId: row.id,
          at: now,
          maxAttempts: row.max_attempts,
          fallbackId: row.fallback_id,
        },
        [part],
      )
      await q.run('UPDATE deliveries SET due_at=?,attempts=? WHERE id=?', [due, row.attempts, id])
    }
  }
  for (const part of cancelled) {
    const source = part.source
    if (!source?.batchId || source.stage === 'recovery') continue
    const remaining = await q.one(
      `SELECT 1 FROM delivery_sources s JOIN deliveries d ON s.delivery_id=d.id
    WHERE s.batch_id=? AND d.status IN ('pending','sending','retry','sent') LIMIT 1`,
      [source.batchId],
    )
    if (remaining) continue
    const released = await q.run(
      'DELETE FROM alert_state WHERE incident_id=? AND rule_id=? AND batch_id=? AND sent_at IS NULL',
      [source.incidentId, source.ruleId, source.batchId],
    )
    if (released) await wakeIssue(q, source.incidentId, now)
  }
  return ready
}
export async function confirm(q: Query, id: string, lease: string, parts: Part[], now: number) {
  const updated = await q.run(
    "UPDATE deliveries SET status='sent',sent_at=?,error=NULL,lease_id=NULL,lease_until=NULL WHERE id=? AND lease_id=?",
    [now, id, lease],
  )
  if (!updated) return
  for (const part of parts) {
    const source = part.source
    if (!source || part.kind === 'manual' || source.stage === 'recovery') continue
    await q.run(
      'UPDATE alert_state SET sent_at=COALESCE(sent_at,?) WHERE incident_id=? AND rule_id=? AND stage=? AND batch_id=?',
      [now, source.incidentId, source.ruleId, source.stage, source.batchId],
    )
    await q.run('UPDATE incidents SET notified_at=? WHERE id=? AND notified_at IS NULL', [
      now,
      source.incidentId,
    ])
    await wakeIssue(q, source.incidentId, now)
  }
  return true
}
