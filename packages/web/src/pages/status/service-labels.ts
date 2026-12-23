import { statusLabelMaxLength, type Monitor, type StatusPageInput } from '@pulse/types'

type Service = StatusPageInput['services'][number]
type Label = 'name' | 'group'

function publicLabel(label: string) {
  // A display name may itself be an endpoint. Don't suggest URLs or literal IPs.
  if (/:\/\/|\b(?:\d{1,3}\.){3}\d{1,3}\b|\[[\da-f:]+\]|^(?:[\da-f]{0,4}:){2}/i.test(label)) return ''
  return label
    .trim()
    .slice(0, statusLabelMaxLength)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd()
}

export function createServiceLabels() {
  // Track suggestions by row so reordering keeps the right fields linked. Saved
  // labels are explicit and no editor metadata travels with the page.
  const linked = new WeakMap<Service, Partial<Record<Label, boolean>>>()
  return {
    edit(service: Service, field: Label, value: string) {
      const next = { ...service, [field]: value }
      linked.set(next, { ...linked.get(service), [field]: false })
      return next
    },
    select(
      service: Service,
      monitor: Pick<Monitor, 'id' | 'name' | 'group'> | undefined,
      ungrouped: string,
    ) {
      const previous = linked.get(service)
      const name = previous?.name || !service.name.trim()
      const group = previous?.group || !service.group.trim()
      const next = {
        monitorId: monitor?.id ?? '',
        name: name ? publicLabel(monitor?.name ?? '') : service.name,
        group: group ? (monitor ? publicLabel(monitor.group) || ungrouped : '') : service.group,
      }
      linked.set(next, { name, group })
      return next
    },
  }
}
