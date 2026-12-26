import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import type {
  NotificationChannel,
  NotificationPolicy as Policy,
  NotificationTemplate,
} from '@pulse/types'
import { useData, ApiError } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { localDate } from '../../lib/utils'
import { Field, CheckBox, IconButton } from '../../components/common'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { NotificationEditor } from '../notifications/editor'
import { Choices, Step, Count } from './shared'

export function PolicyEditor({
  item,
  channels,
  close,
}: {
  item?: Policy
  channels: NotificationChannel[]
  close: (saved: boolean) => void
}) {
  const { t } = useI18n()
  const templates = useData<NotificationTemplate[]>('/templates')
  const [templateId, setTemplateId] = useState(item?.templateId ?? '')
  const initialSilence = item?.silenceUntil ? localDate(item.silenceUntil) : ''
  const [selected, setSelected] = useState(item?.channelIds ?? [])
  const [steps, setSteps] = useState<Policy['escalations']>(item?.escalations ?? [])
  const [quiet, setQuiet] = useState(!!item?.quiet)
  const [recovery, setRecovery] = useState(item?.recovery ?? true)
  const [fallback, setFallback] = useState(item?.fallbackId ?? '')
  const options = channels.map((c) => ({
    id: c.id,
    name: c.name + (c.enabled ? '' : t('（已禁用）', ' (disabled)')),
  }))
  const primary = new Set([...selected, ...steps.flatMap((s) => s.channelIds)])
  function values(f: FormData) {
    if (
      steps.some(
        (s, i) =>
          !s.channelIds.length || s.afterSec < 1 || (i > 0 && s.afterSec <= steps[i - 1].afterSec),
      )
    )
      throw new ApiError(400, 'invalid_escalation')
    if (primary.has(fallback)) throw new ApiError(400, 'invalid_fallback')
    if (quiet && f.get('start') === f.get('end'))
      throw new ApiError(
        400,
        t('静默时段的开始和结束时间不能相同', 'Quiet hours must start and end at different times'),
      )
    const silence = String(f.get('silenceUntil') ?? '')
    return {
      name: f.get('name'),
      channelIds: selected,
      templateId: templateId || null,
      language: f.get('language'),
      recovery,
      repeatSec: Number(f.get('repeatSec')),
      cooldownSec: Number(f.get('cooldownSec')),
      groupSec: Number(f.get('groupSec')),
      maxAttempts: Number(f.get('maxAttempts')),
      fallbackId: fallback || null,
      escalations: steps,
      // The date control displays minutes. Preserve seconds on an unrelated edit.
      silenceUntil:
        silence === initialSilence ? (item?.silenceUntil ?? null) : silence ? Date.parse(silence) : null,
      quiet: quiet
        ? { start: f.get('start'), end: f.get('end'), offsetMin: Number(f.get('offsetMin')) }
        : null,
    }
  }
  function change(index: number, patch: Partial<Policy['escalations'][number]>) {
    setSteps(steps.map((s, i) => (index === i ? { ...s, ...patch } : s)))
  }
  return (
    <NotificationEditor
      path="/policies"
      id={item?.id}
      values={values}
      disabled={!selected.length || !templates.data}
      error={templates.error}
      title={
        item
          ? t('编辑通知策略', 'Edit notification policy')
          : t('新建通知策略', 'New notification policy')
      }
      close={close}
    >
      <Field label={t('策略名称', 'Policy name')}>
        <Input
          required
          maxLength={120}
          defaultValue={item?.name}
          name="name"
          placeholder={t('例如，生产环境值班', 'e.g. Production on-call')}
          autoFocus
        />
      </Field>
      <Step n={1} title={t('发送通知', 'Notify')}>
        <Choices
          label={t('并行发送至（至少一项）', 'Channels in parallel (choose at least one)')}
          options={options}
          value={selected}
          set={setSelected}
        />
        <div className="grid-fields">
          <Field label={t('消息模板', 'Message template')}>
            <select
              name="templateId"
              value={templateId}
              onChange={(e) => setTemplateId(e.currentTarget.value)}
              disabled={!templates.data}
              className="control"
            >
              {!templates.data ? (
                <option value={templateId}>
                  {templates.error ? t('模板不可用', 'Templates unavailable') : t('加载中', 'Loading')}
                </option>
              ) : (
                <option value="">{t('内置模板', 'Built-in template')}</option>
              )}
              {templates.data?.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={t('通知语言', 'Notification language')}
            hint={
              templateId &&
              t(
                '仅在回退到内置模板时生效。',
                'Only applies if the built-in template is used as a fallback.',
              )
            }
          >
            <select name="language" defaultValue={item?.language ?? 'en'} className="control">
              <option value="en">English</option>
              <option value="zh">中文</option>
            </select>
          </Field>
        </div>
        <CheckBox checked={recovery} onChange={setRecovery}>
          {t(
            '向已通知的渠道发送恢复消息和故障时长',
            'Send recovery and duration to previously notified channels',
          )}
        </CheckBox>
      </Step>
      <Step n={2} title={t('提醒、聚合与冷却', 'Reminders, grouping and cooldown')}>
        <div className="grid-fields">
          <Count
            label={t('重复间隔（秒）', 'Repeat every (s)')}
            initial={item?.repeatSec ?? 0}
            name="repeatSec"
          />
          <Count
            label={t('冷却时间（秒）', 'Cooldown (s)')}
            initial={item?.cooldownSec ?? 0}
            name="cooldownSec"
          />
          <Count
            label={t('聚合窗口（秒）', 'Group window (s)')}
            initial={item?.groupSec ?? 0}
            max={3600}
            name="groupSec"
          />
          <Field label={t('临时静默至（本地时间）', 'Silence until (local)')}>
            <Input type="datetime-local" name="silenceUntil" defaultValue={initialSilence} />
          </Field>
        </div>
        <p className="subtle">
          {t(
            '0 表示关闭该项。聚合窗口内同规则、同等级和同渠道的消息合并发送。',
            'Zero disables a setting. Messages for the same rule, severity and channel are combined within the group window.',
          )}
        </p>
        <CheckBox checked={quiet} onChange={setQuiet}>
          {t('每日静默时段', 'Daily quiet hours')}
        </CheckBox>
        {quiet && (
          <div className="grid-fields">
            <Field label={t('开始', 'Start')}>
              <Input name="start" type="time" required defaultValue={item?.quiet?.start ?? '22:00'} />
            </Field>
            <Field label={t('结束', 'End')}>
              <Input name="end" type="time" required defaultValue={item?.quiet?.end ?? '07:00'} />
            </Field>
            <Count
              label={t('UTC 偏移量（分钟）', 'UTC offset (minutes)')}
              name="offsetMin"
              min={-720}
              max={840}
              initial={item?.quiet?.offsetMin ?? -new Date().getTimezoneOffset()}
            />
          </div>
        )}
      </Step>
      <Step n={3} title={t('故障升级', 'Escalate')}>
        {steps.map((step, i) => (
          <div className="stack rounded-lg bg-muted p-3" key={i}>
            <div className="spread">
              <Field label={t('故障持续秒数', 'Seconds since incident opened')}>
                <Input
                  type="number"
                  required
                  min={1}
                  max={31536000}
                  value={step.afterSec || ''}
                  onChange={(e) => change(i, { afterSec: Number(e.target.value) })}
                />
              </Field>
              <IconButton
                label={t('移除升级步骤 ', 'Remove escalation ') + (i + 1)}
                onClick={() => setSteps(steps.filter((_, n) => n !== i))}
              >
                <Trash2 />
              </IconButton>
            </div>
            <Choices
              label={t('升级通知渠道', 'Escalation channels')}
              options={options}
              value={step.channelIds}
              set={(channelIds) => change(i, { channelIds })}
            />
          </div>
        ))}
        <Button
          type="button"
          className="w-fit"
          size="sm"
          variant="outline"
          disabled={steps.length >= 12}
          onClick={() =>
            setSteps([...steps, { afterSec: (steps.at(-1)?.afterSec ?? 0) + 300, channelIds: [] }])
          }
        >
          <Plus />
          {t('添加升级步骤', 'Add escalation')}
        </Button>
      </Step>
      <Step n={4} title={t('失败处理', 'On delivery failure')}>
        <div className="grid-fields">
          <Count
            name="maxAttempts"
            label={t('最大尝试次数（包含首次）', 'Maximum attempts, including first')}
            min={1}
            max={10}
            initial={item?.maxAttempts ?? 3}
          />
          <Field label={t('最终失败后使用备用渠道', 'Fallback channel')}>
            <select value={fallback} onChange={(e) => setFallback(e.target.value)} className="control">
              <option value="">{t('不使用', 'None')}</option>
              {options.map((c) => (
                <option key={c.id} disabled={primary.has(c.id)} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </Step>
    </NotificationEditor>
  )
}
