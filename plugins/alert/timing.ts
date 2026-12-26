import type { NotificationPolicy, AlertRule, Incident, MonitorSettings } from '@pulse/types'
export const recipientKey = (ids: string[]) => [...ids].sort().join(',')
export const escalationKey = (step: NotificationPolicy['escalations'][number]) =>
  'escalation:' + step.afterSec + ':' + recipientKey(step.channelIds)
export function reminderAt(policy: NotificationPolicy, sentAt: number) {
  return sentAt + Math.max(policy.repeatSec, policy.cooldownSec) * 1000
}
export function matches(rule: AlertRule, incident: Incident, monitor: MonitorSettings) {
  return (
    rule.enabled &&
    (!rule.monitorIds.length || rule.monitorIds.includes(incident.monitorId)) &&
    rule.tags.every((tag) => monitor.tags.includes(tag)) &&
    rule.severities.includes(incident.severity) &&
    rule.statuses.some((status) => status === incident.lastStatus) &&
    incident.failures >= rule.minFailures
  )
}
function minutes(hm: string) {
  const [hours, mins] = hm.split(':').map(Number)
  return hours * 60 + mins
}
/** Return the first eligible wall time in the configured fixed UTC offset. */
export function audibleAt(policy: Pick<NotificationPolicy, 'quiet' | 'silenceUntil'>, now: number) {
  const at = Math.max(now, policy.silenceUntil ?? 0)
  const quiet = policy.quiet
  if (!quiet) return at
  const start = minutes(quiet.start),
    end = minutes(quiet.end)
  const minute = (((Math.floor(at / 60000) + quiet.offsetMin) % 1440) + 1440) % 1440
  const inside = start < end ? minute >= start && minute < end : minute >= start || minute < end
  if (!inside) return at
  return (Math.floor(at / 60000) + ((end - minute + 1440) % 1440)) * 60000
}
