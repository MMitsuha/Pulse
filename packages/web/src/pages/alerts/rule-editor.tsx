import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import {
  levels,
  type Severity,
  type NotificationPolicy,
  type AlertRule,
  type Monitor,
} from '@pulse/types'
import { useData, request, invalidate } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { Field, CheckBox, Modal, FormActions, Failure } from '../../components/common'
import { Input } from '../../components/ui/input'
import { Choices, Step, Count } from './shared'

export function RuleEditor({
  item,
  policies,
  close,
}: {
  item?: AlertRule
  policies: NotificationPolicy[]
  close: () => void
}) {
  const { t } = useI18n()
  const [enabled, setEnabled] = useState(item?.enabled ?? true)
  const [severities, setSeverities] = useState<Severity[]>(item?.severities ?? [...levels])
  const [statuses, setStatuses] = useState<AlertRule['statuses']>(item?.statuses ?? ['DOWN'])
  const [targetIds, setTargetIds] = useState(item?.monitorIds ?? [])
  const monitors = useData<Monitor[]>('/monitors')
  const valid = !!statuses.length && !!severities.length
  const save = useMutation({
    mutationFn: (f: FormData) =>
      request(item ? '/rules/' + item.id : '/rules', item ? 'PUT' : 'POST', {
        name: f.get('name'),
        enabled,
        severities,
        statuses,
        monitorIds: targetIds,
        tags: String(f.get('tags'))
          .split(/[,，]/)
          .map((tag) => tag.trim())
          .filter(Boolean),
        delaySec: Number(f.get('delaySec')),
        minFailures: Number(f.get('minFailures')),
        policyId: f.get('policyId'),
      }),
    onSuccess: async () => {
      await invalidate('/rules')
      close()
    },
  })
  const selected =
    monitors.data?.filter((m) => !m.policyId).map((m) => ({ id: m.id, name: m.name })) ?? []
  const missing = targetIds.filter((id) => !selected.some((m) => m.id === id))
  return (
    <Modal
      fixedActions
      wide
      title={item ? t('编辑告警规则', 'Edit alert rule') : t('新建告警规则', 'New alert rule')}
      onClose={close}
    >
      <form
        className="flex min-h-0 flex-col"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid && !save.isPending) save.mutate(new FormData(e.currentTarget))
        }}
      >
        <div className="stack min-h-0 overflow-y-auto overscroll-contain p-4 sm:px-5">
          <Field label={t('规则名称', 'Rule name')}>
            <Input
              name="name"
              autoFocus
              defaultValue={item?.name}
              required
              maxLength={120}
              placeholder={t('例如，生产服务中断', 'e.g. Production outage')}
            />
          </Field>
          <Step n={1} title={t('触发条件', 'Trigger')}>
            <Choices
              label={t('故障状态（至少一项）', 'Service state (choose at least one)')}
              options={[
                { id: 'DOWN', name: t('故障', 'Down') },
                { id: 'DEGRADED', name: t('性能下降', 'Degraded') },
              ]}
              value={statuses}
              set={setStatuses}
            />
            <div className="grid-fields">
              <Count
                name="minFailures"
                initial={item?.minFailures ?? 1}
                min={1}
                max={100}
                label={t('连续异常次数', 'Consecutive bad checks')}
              />
              <Count
                name="delaySec"
                initial={item?.delaySec ?? 0}
                label={t('故障持续时间（秒）', 'Incident duration (s)')}
              />
            </div>
            <p className="subtle">
              {t(
                '仅在服务已进入故障或降级状态，且以上两个阈值均满足时触发。',
                'Both thresholds must be met after a service is marked down or degraded.',
              )}
            </p>
          </Step>
          <Step n={2} title={t('筛选范围', 'Match services')}>
            <Choices
              label={t('告警等级（至少一项）', 'Severity (choose at least one)')}
              value={severities}
              set={setSeverities}
              options={levels.map((id) => ({
                id,
                name: {
                  Info: t('信息', 'Info'),
                  Warning: t('警告', 'Warning'),
                  Critical: t('严重', 'Critical'),
                }[id],
              }))}
            />
            <Field
              label={t('必须包含的所有标签', 'Require all tags')}
              hint={t('逗号分隔，留空匹配全部标签。', 'Use commas. Leave blank for all tags.')}
            >
              <Input name="tags" defaultValue={item?.tags.join(', ')} placeholder="production, api" />
            </Field>
            {!!(selected.length || missing.length) && (
              <Choices
                label={t(
                  '指定监控（不选时匹配所有使用全局规则的服务）',
                  'Services (none selected means all using global rules)',
                )}
                options={[
                  ...selected,
                  ...missing.map((id) => ({
                    id,
                    name: t('已移除或使用独立策略', 'Removed or uses a direct policy'),
                  })),
                ]}
                value={targetIds}
                set={setTargetIds}
              />
            )}
            <Failure error={monitors.error} />
          </Step>
          <Step n={3} title={t('通知动作', 'Notify')}>
            <Field label={t('使用通知策略', 'Notification policy')}>
              <select className="control" name="policyId" required defaultValue={item?.policyId}>
                {policies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <CheckBox checked={enabled} onChange={setEnabled}>
              {t('启用此规则', 'Enable rule')}
            </CheckBox>
          </Step>
        </div>
        {save.error && (
          <div className="px-4 pb-3 sm:px-5">
            <Failure error={save.error} />
          </div>
        )}
        <FormActions
          className="mt-0 shrink-0 px-4 py-3 sm:px-5"
          onClose={close}
          pending={save.isPending}
          disabled={!valid}
        />
      </form>
    </Modal>
  )
}
