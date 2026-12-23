import { statusServiceLimit, type Monitor, type StatusPageInput } from '@pulse/types'
import type { createServiceLabels } from './service-labels'

type Source = Pick<Monitor, 'id' | 'name' | 'group'>

export function serviceAdditions(
  services: StatusPageInput['services'],
  monitors: Source[],
  labels: ReturnType<typeof createServiceLabels>,
  ungrouped: string,
) {
  const selected = new Set(services.map((service) => service.monitorId))
  const remaining = statusServiceLimit - services.length
  const unfinished = services.findIndex((service) => !service.monitorId)
  const all: Source[] = []
  const groups = new Map<string, Source[]>()
  const seen = new Set(selected)
  for (const monitor of monitors) {
    // Keep the raw empty group distinct from a group literally named "Ungrouped".
    const group = groups.get(monitor.group) ?? []
    groups.set(monitor.group, group)
    if (seen.has(monitor.id)) continue
    seen.add(monitor.id)
    group.push(monitor)
    all.push(monitor)
  }

  const blocked = unfinished !== -1 || remaining <= 0 || !all.length
  function batch(candidates: Source[]) {
    const count = candidates.length
    const disabled = blocked || !count || count > remaining
    return {
      count,
      disabled,
      append() {
        if (disabled) return services
        return services.concat(
          candidates.map((monitor) =>
            labels.select({ monitorId: '', name: '', group: '' }, monitor, ungrouped),
          ),
        )
      },
    }
  }

  return {
    selected,
    blocked,
    remaining,
    unfinished,
    all: batch(all),
    groups: new Map(Array.from(groups, ([name, candidates]) => [name, batch(candidates)])),
  }
}
