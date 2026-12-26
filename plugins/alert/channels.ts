import type { PolicyConfig } from '@pulse/types'

export function primaryAndEscalationIds(policy: Pick<PolicyConfig, 'channelIds' | 'escalations'>) {
  return [...policy.channelIds, ...policy.escalations.flatMap((step) => step.channelIds)]
}

export function policyChannelError(policy: PolicyConfig, available: ReadonlySet<string>) {
  const targets = primaryAndEscalationIds(policy)
  const { fallbackId } = policy
  if (targets.some((id) => !available.has(id)) || (fallbackId && !available.has(fallbackId)))
    return 'invalid_channel'
  if (fallbackId && targets.includes(fallbackId)) return 'invalid_fallback'
}
