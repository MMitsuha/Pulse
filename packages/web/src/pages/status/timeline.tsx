import { useId, useState } from 'react'
import { CalendarClock, CircleAlert } from 'lucide-react'
import type { PublicService } from '@pulse/types'
import { State, statusInfo } from '../../components/monitor-status'
import { useI18n } from '../../lib/i18n'
import { cn, number } from '../../lib/utils'

function color(uptime: number | null) {
  if (uptime === null) return 'var(--border)'
  if (uptime === 100) return statusInfo.UP.bar
  return uptime === 0 ? statusInfo.DOWN.bar : statusInfo.DEGRADED.bar
}

export function Legend() {
  const { t } = useI18n()
  const entries: [number | null, string][] = [
    [100, t('全部成功', 'All passed')],
    [50, t('部分失败', 'Some failed')],
    [0, t('全部失败', 'All failed')],
    [null, t('无采样', 'No data')],
  ]
  return (
    <div className="row flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {entries.map(([value, label]) => (
        <span className="row gap-1.5" key={label}>
          <span className="size-2 rounded-sm" style={{ backgroundColor: color(value) }} />
          {label}
        </span>
      ))}
    </div>
  )
}

function Timeline({ service }: { service: PublicService }) {
  const { t } = useI18n()
  const id = useId()
  const [day, setDay] = useState<number | null>(null)
  const points = service.history
  if (!points.length) return null
  const index = points.findIndex((p) => p.at === day)
  const current = index === -1 ? points.length - 1 : index
  const selected = points[current]
  const date = (at: number) =>
    new Date(at).toLocaleDateString(t('zh-CN', 'en-GB'), {
      timeZone: 'UTC',
      month: 'short',
      day: 'numeric',
    })
  const label =
    date(selected.at) +
    ' · ' +
    (selected.uptime === null ? t('无采样', 'No data') : number(selected.uptime, '%', 2))
  return (
    <div className="mt-3">
      <div className="relative rounded-sm focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background">
        <div aria-hidden className="flex h-7 gap-0.5 sm:gap-1">
          {points.map((p) => (
            <div
              key={p.at}
              style={{ backgroundColor: color(p.uptime) }}
              className={cn(
                'min-w-0 flex-1 rounded-[3px]',
                day !== null &&
                  p === selected &&
                  'ring-1 ring-foreground ring-offset-1 ring-offset-background',
              )}
            />
          ))}
        </div>
        <input
          type="range"
          aria-label={service.name + ' · ' + t('每日可用率', 'Daily uptime')}
          aria-valuetext={label}
          aria-describedby={`${id}-start ${id}-end`}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          min={0}
          max={points.length - 1}
          value={current}
          onFocus={() => setDay(selected.at)}
          onChange={(e) => setDay(points[Number(e.target.value)].at)}
          onPointerMove={(e) => {
            if (e.pointerType !== 'mouse' || e.buttons) return
            const bounds = e.currentTarget.getBoundingClientRect()
            const index = Math.floor(((e.clientX - bounds.left) * points.length) / bounds.width)
            if (points[index]) setDay(points[index].at)
          }}
        />
      </div>
      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span id={id + '-start'}>{date(points[0].at)}</span>
        <span className="font-medium text-foreground">{label}</span>
        <span id={id + '-end'}>{t('今天', 'Today')} · UTC</span>
      </div>
    </div>
  )
}

export function TimeRange({ start, end }: { start: number; end: number | null }) {
  const { t } = useI18n()
  const fmt = (at: number) =>
    new Date(at).toLocaleString(t('zh-CN', 'en-GB'), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  return (
    <span>
      {fmt(start)}
      {end !== null && <> – {fmt(end)}</>}
    </span>
  )
}

export function ServiceRow({ service, asOf }: { service: PublicService; asOf: number }) {
  const { t } = useI18n()
  return (
    <article className="min-w-0 px-4 py-5 sm:px-6">
      <div className="spread gap-y-2">
        <h4 className="min-w-0 font-medium [overflow-wrap:anywhere]">{service.name}</h4>
        <div className="row flex-wrap gap-3">
          <span className="text-[13px] text-muted-foreground">
            {service.uptime === null ? t('暂无采样', 'No data yet') : number(service.uptime, '%', 2)}
          </span>
          <State status={service.status} />
        </div>
      </div>
      <Timeline service={service} />
      {!!service.maintenance.length && (
        <div className="mt-4 grid gap-2">
          {service.maintenance.map((w, i) => (
            <p key={i} className="row flex-wrap gap-y-1 text-[13px]">
              <CalendarClock size={15} className="text-[var(--chart)]" />
              {w.startsAt <= asOf
                ? t('维护中', 'Under maintenance')
                : t('计划维护', 'Planned maintenance')}
              <span className="text-muted-foreground">
                <TimeRange start={w.startsAt} end={w.endsAt} />
              </span>
            </p>
          ))}
        </div>
      )}
      {!!service.incidents.length && (
        <details
          className="mt-3 text-[13px]"
          open={service.incidents.some((i) => i.endsAt === null) || undefined}
        >
          <summary className="w-fit text-muted-foreground">
            {t('近期故障', 'Recent incidents')} ({service.incidents.length})
          </summary>
          <ul className="mt-2 grid gap-2">
            {service.incidents.map((i, index) => (
              <li key={index} className="row flex-wrap gap-y-1">
                <CircleAlert
                  size={14}
                  className={i.endsAt === null ? 'text-destructive' : 'text-muted-foreground'}
                />
                {i.endsAt === null ? t('进行中', 'Ongoing') : t('已解决', 'Resolved')}
                <span className="text-muted-foreground">
                  <TimeRange start={i.startsAt} end={i.endsAt} />
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </article>
  )
}
