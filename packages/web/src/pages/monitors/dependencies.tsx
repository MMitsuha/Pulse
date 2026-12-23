import { X } from 'lucide-react'
import type { Monitor } from '@pulse/types'
import { Failure, Field, IconButton } from '../../components/common'
import { State } from '../../components/monitor-status'
import { useData } from '../../lib/api'
import { useI18n } from '../../lib/i18n'

/** Any downstream, even an indirect one, would introduce a cycle. */
function downstream(monitors: Monitor[], id?: string) {
  const blocked = new Set<string>()
  if (!id) return blocked
  const children = new Map<string, string[]>()
  for (const monitor of monitors) {
    for (const parent of monitor.dependsOn ?? []) {
      const list = children.get(parent) ?? []
      list.push(monitor.id)
      children.set(parent, list)
    }
  }
  blocked.add(id)
  for (const parent of blocked) for (const child of children.get(parent) ?? []) blocked.add(child)
  return blocked
}

export function DependencyFields({
  id,
  value,
  onChange,
}: {
  id?: string
  value: string[]
  onChange: (ids: string[]) => void
}) {
  const { t } = useI18n()
  const { data, error } = useData<Monitor[]>('/monitors')
  const monitors = data ?? []
  const blocked = downstream(monitors, id)
  const options = monitors.filter((m) => m.id !== id && !value.includes(m.id))
  const full = value.length >= 20
  const byId = new Map(monitors.map((m) => [m.id, m]))
  const counts = new Map<string, number>()
  for (const m of monitors) counts.set(m.name, (counts.get(m.name) ?? 0) + 1)
  function label(m: Monitor) {
    const group = m.group ? ' · ' + m.group : ''
    const suffix = counts.get(m.name)! > 1 ? ' · ' + m.id.slice(0, 8) : ''
    return m.name + group + suffix
  }
  return (
    <section className="stack min-w-0 gap-2 border-t pt-4">
      <Field
        label={t('上游监控', 'Upstream monitors')}
        hint={t(
          '任一所选上游发生故障时，暂缓本服务的自动故障通知。检测和故障记录照常保留。',
          'While any selected upstream is down, automatic alerts for this service are deferred. Checks and incident tracking continue.',
        )}
      >
        <select
          className="control"
          value=""
          disabled={full || !options.length}
          onChange={(event) => onChange([...value, event.target.value])}
        >
          <option value="" disabled>
            {!data
              ? t('加载中', 'Loading')
              : full
                ? t('已达到 20 个上游监控的上限', 'Limit of 20 upstream monitors reached')
                : !options.length
                  ? t('没有其他监控', 'No other monitors')
                  : t('添加上游监控', 'Add upstream monitor') + ' (' + value.length + '/20)'}
          </option>
          {options.map((m) => (
            <option key={m.id} value={m.id} disabled={blocked.has(m.id)}>
              {label(m) + (blocked.has(m.id) ? t(' · 下游服务', ' · Downstream') : '')}
            </option>
          ))}
        </select>
      </Field>
      <Failure error={error} />
      {value.map((parent) => {
        const monitor = byId.get(parent)
        const name = monitor ? label(monitor) : parent
        return (
          <div key={parent} className="row rounded-md border py-1 pr-1 pl-3">
            <span className="min-w-0 flex-1 break-all text-[13px]">{name}</span>
            {monitor && <State status={monitor.status} />}
            <IconButton
              label={t('移除上游 ', 'Remove upstream ') + name}
              onClick={() => onChange(value.filter((item) => item !== parent))}
            >
              <X />
            </IconButton>
          </div>
        )
      })}
    </section>
  )
}
