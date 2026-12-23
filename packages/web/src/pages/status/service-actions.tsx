import { useState } from 'react'
import { statusServiceLimit, type StatusPageInput } from '@pulse/types'
import { Button } from '../../components/ui/button'
import { useI18n } from '../../lib/i18n'
import type { serviceAdditions } from './service-additions'

export function ServiceActions({
  additions,
  onChange,
}: {
  additions: ReturnType<typeof serviceAdditions>
  onChange: (services: StatusPageInput['services']) => void
}) {
  const { t } = useI18n()
  const [choice, setChoice] = useState('')
  const { groups, all, remaining, unfinished, blocked } = additions
  // Reserve the empty option for the prompt, even when the group name is empty.
  const group = choice ? groups.get(choice.slice('group:'.length)) : undefined
  function hint() {
    if (unfinished !== -1)
      return t(
        `请先为第 ${unfinished + 1} 项选择监控，或移除该项。`,
        `Select a monitor for service ${unfinished + 1} or remove it first.`,
      )
    if (remaining <= 0)
      return t(
        `已达到 ${statusServiceLimit} 项服务上限。`,
        `Limit of ${statusServiceLimit} services reached.`,
      )
    if (!all.count) return t('已添加全部监控。', 'All monitors have been added.')
    if (all.count > remaining)
      return t(
        `还可添加 ${remaining} 项。请选择能完整添加的分组，或逐项添加。`,
        `Room for ${remaining} more. Choose a group that fits or add services individually.`,
      )
    return t('只添加尚未选用的监控。', 'Only monitors not yet on this page will be added.')
  }
  return (
    <div className="stack gap-2">
      <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <select
          aria-label={t('监控分组', 'Monitor group')}
          className="control col-span-2 sm:col-span-1"
          value={group ? choice : ''}
          disabled={blocked}
          onChange={(e) => setChoice(e.target.value)}
        >
          <option value="">{t('选择监控分组', 'Select a monitor group')}</option>
          {[...groups].map(([name, batch]) => (
            <option key={name} value={'group:' + name} disabled={!batch.count}>
              {name ? t(`「${name}」`, `“${name}”`) : t('未分组', 'Ungrouped')} (+{batch.count})
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="outline"
          className="min-w-0 gap-1 px-2 text-[13px]"
          disabled={!group || group.disabled}
          onClick={() => group && onChange(group.append())}
        >
          {t('按分组添加', 'Add group')}
          {group && <span className="tabular-nums">+{group.count}</span>}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-w-0 gap-1 px-2 text-[13px]"
          disabled={all.disabled}
          onClick={() => onChange(all.append())}
        >
          {t('全部添加', 'Add all')}
          <span className="tabular-nums">+{all.count}</span>
        </Button>
      </div>
      <div className="text-xs leading-5 text-muted-foreground" role="status">
        {hint()}
      </div>
    </div>
  )
}
