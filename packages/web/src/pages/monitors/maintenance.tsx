import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { CalendarClock } from 'lucide-react'
import {
  maintenanceAt,
  maintenanceLimit,
  maintenanceSeries,
  type MaintenanceRepeat,
  type Monitor,
  type MonitorBatch,
} from '@pulse/types'
import { Failure, Field, FormActions, Modal } from '../../components/common'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { invalidate, request } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { localDate } from '../../lib/utils'

type Mode = 'now' | 'schedule' | 'end'
export function MaintenanceAction({
  monitors,
  done,
  disabled,
}: {
  monitors: Monitor[]
  done?: () => void
  disabled?: boolean
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        size="sm"
        type="button"
        disabled={disabled}
        variant="outline"
        onClick={() => setOpen(true)}
      >
        <CalendarClock />
        {t('安排维护', 'Schedule maintenance')}
      </Button>
      {open && <MaintenanceDialog monitors={monitors} close={() => setOpen(false)} done={done} />}
    </>
  )
}

function MaintenanceDialog({
  monitors,
  close,
  done,
}: {
  monitors: Monitor[]
  close: () => void
  done?: () => void
}) {
  const { t, time } = useI18n()
  const [mode, setMode] = useState<Mode>('now')
  const [title, setTitle] = useState(t('计划维护', 'Scheduled maintenance'))
  const [duration, setDuration] = useState(1800)
  const [start, setStart] = useState(() => localDate(Date.now() + 3600000))
  const [end, setEnd] = useState(() => localDate(Date.now() + 7200000))
  const [frequency, setFrequency] = useState<MaintenanceRepeat['frequency'] | ''>('')
  const [count, setCount] = useState(4)
  const now = Date.now()
  const startsAt = Date.parse(start),
    endsAt = Date.parse(end)
  const active = monitors.filter((m) => maintenanceAt(m.windows, now))
  const targets = mode === 'end' ? active : monitors
  const repeat =
    mode === 'schedule' && frequency
      ? { frequency, count, offsetMin: -new Date(startsAt).getTimezoneOffset() }
      : undefined
  const series =
    repeat &&
    Number.isInteger(count) &&
    count >= 2 &&
    count <= maintenanceLimit &&
    startsAt > now &&
    endsAt > startsAt
      ? maintenanceSeries({ title, startsAt, endsAt }, repeat)
      : []
  const valid =
    mode === 'end'
      ? !!active.length
      : !!title.trim() &&
        (mode === 'now' || (startsAt > now && endsAt > startsAt && (!repeat || !!series.length)))
  const save = useMutation({
    mutationFn: (command: MonitorBatch) =>
      request<{ affected: number }>('/monitors/bulk', 'POST', command),
    async onSuccess() {
      await invalidate('/monitors', '/incidents', '/overview', '/audit', '/public/status/')
      close()
      done?.()
    },
  })
  const dismiss = () => {
    if (!save.isPending) close()
  }
  const options: [Mode, string][] = [
    ['now', t('立即开始', 'Start now')],
    ['schedule', t('指定时间', 'Schedule')],
  ]
  if (active.length || mode === 'end') options.push(['end', t('提前结束', 'End early')])
  return (
    <Modal fixedActions title={t('安排维护', 'Schedule maintenance')} onClose={dismiss}>
      <form
        className="flex min-h-0 flex-col"
        onSubmit={(event) => {
          event.preventDefault()
          if (!valid || save.isPending) return
          const ids = targets.map((m) => m.id)
          save.mutate(
            mode === 'end'
              ? { ids, action: 'end-maintenance' }
              : {
                  ids,
                  action: 'maintenance',
                  repeat,
                  window:
                    mode === 'now' ? { title, durationSec: duration } : { title, startsAt, endsAt },
                },
          )
        }}
      >
        <div className="stack min-h-0 overflow-y-auto overscroll-contain p-4 sm:px-5">
          <div className="segmented">
            {options.map(([key, label]) => (
              <button
                key={key}
                className="flex-1 justify-center"
                disabled={save.isPending}
                type="button"
                aria-pressed={mode === key}
                onClick={() => {
                  setMode(key)
                  save.reset()
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <section className="stack gap-2">
            <h3 className="text-[13px] font-medium">
              {t('影响范围', 'Affected services')}{' '}
              <span className="text-muted-foreground">({targets.length})</span>
            </h3>
            <ul className="max-h-28 divide-y overflow-auto rounded-lg border">
              {targets.map((m) => {
                const until = maintenanceAt(m.windows, now)
                return (
                  <li key={m.id} className="row justify-between px-3 py-2 text-[13px]">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{m.name}</span>
                    {m.status === 'PAUSED' ? (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {t('已暂停', 'Paused')}
                      </span>
                    ) : (
                      !!until && (
                        <span className="text-right text-xs text-muted-foreground">
                          {t('维护至 ', 'Until ') + time(until)}
                        </span>
                      )
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
          {mode !== 'end' && (
            <>
              <Field label={t('维护名称', 'Maintenance name')}>
                <Input
                  required
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </Field>
              {mode === 'now' ? (
                <Field label={t('持续时间', 'Duration')}>
                  <select
                    className="control"
                    value={duration}
                    onChange={(e) => setDuration(Number(e.target.value))}
                  >
                    {[15, 30, 60, 120, 240, 480].map((min) => (
                      <option key={min} value={min * 60}>
                        {min < 60 ? min + t(' 分钟', ' min') : min / 60 + t(' 小时', ' h')}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : (
                <>
                  <div className="grid-fields">
                    <Field label={t('开始（本地时间）', 'Start (local)')}>
                      <Input
                        type="datetime-local"
                        required
                        value={start}
                        onChange={(e) => setStart(e.target.value)}
                      />
                    </Field>
                    <Field label={t('结束（本地时间）', 'End (local)')}>
                      <Input
                        type="datetime-local"
                        required
                        value={end}
                        onChange={(e) => setEnd(e.target.value)}
                      />
                    </Field>
                  </div>
                  {start &&
                    end &&
                    (!Number.isFinite(startsAt) || startsAt <= now || endsAt <= startsAt) && (
                      <p role="alert" className="text-[13px] text-destructive">
                        {startsAt <= now
                          ? t('请选择未来的开始时间。', 'Choose a future start time.')
                          : t('结束时间必须晚于开始时间。', 'End must be after start.')}
                      </p>
                    )}
                  <div className="grid-fields">
                    <Field label={t('重复频率', 'Repeat')}>
                      <select
                        className="control"
                        value={frequency}
                        onChange={(e) => setFrequency(e.target.value as typeof frequency)}
                      >
                        <option value="">{t('不重复', 'Once')}</option>
                        <option value="weekly">{t('每周', 'Weekly')}</option>
                        <option value="monthly">{t('每月', 'Monthly')}</option>
                      </select>
                    </Field>
                    {frequency && (
                      <Field label={t('总次数（含首次）', 'Occurrences including first')}>
                        <Input
                          type="number"
                          required
                          min={2}
                          max={maintenanceLimit}
                          value={count || ''}
                          onChange={(e) => setCount(Number(e.target.value))}
                        />
                      </Field>
                    )}
                  </div>
                  {!!series.length && (
                    <div className="stack gap-1 rounded-lg bg-muted p-3 text-[13px]">
                      <strong>{t('共 ' + count + ' 次维护', count + ' maintenance windows')}</strong>
                      <p className="subtle">
                        {t(
                          '沿用首次维护的 UTC 偏移量，月末缺少对应日期时取当月最后一天。',
                          'Uses the first UTC offset. Shorter months use their last day.',
                        )}
                      </p>
                      <ol className="max-h-28 overflow-auto">
                        {series.map((w) => (
                          <li key={w.startsAt}>
                            {time(w.startsAt)} – {time(w.endsAt)}
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </>
              )}
            </>
          )}
          <p className="subtle">
            {mode === 'end'
              ? t(
                  '将结束当前生效的所有维护时段。未来计划和已暂停的监控保持不变。',
                  'Ends all active windows. Future schedules and paused monitors stay unchanged.',
                )
              : t(
                  '维护期间停止检测和告警，结束后自动恢复。已暂停的监控保持暂停。',
                  'Checks and alerts stop during maintenance and resume afterwards. Paused monitors stay paused.',
                )}
          </p>
          <Failure error={save.error} />
        </div>
        <FormActions
          className="mt-0 shrink-0 px-4 py-3 sm:px-5"
          onClose={dismiss}
          pending={save.isPending}
          disabled={!valid}
          label={
            mode === 'end'
              ? t('结束维护', 'End maintenance')
              : mode === 'now'
                ? t('开始维护', 'Start maintenance')
                : t('保存计划', 'Save schedule')
          }
        />
      </form>
    </Modal>
  )
}

export function MaintenanceSummary({ monitor }: { monitor: Monitor }) {
  const { t, time } = useI18n()
  const now = Date.now()
  const until = maintenanceAt(monitor.windows, now)
  const next = monitor.windows.find((w) => w.startsAt > now)
  if (!until && !next) return null
  return (
    <p className="row mt-2 text-[13px] text-muted-foreground">
      <CalendarClock size={14} />
      {until
        ? t('维护至 ', 'Maintenance until ') + time(until)
        : t('下次维护 ', 'Next maintenance ') + time(next!.startsAt) + ' – ' + time(next!.endsAt)}
    </p>
  )
}
