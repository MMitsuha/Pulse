import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Download, RefreshCw } from 'lucide-react'
import type { MonthlyReport, ReportTotals } from '@pulse/types'
import { Empty, Failure, Field, Heading, Loading } from '../components/common'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { canKeepData, useData } from '../lib/api'
import { downloadFile } from '../lib/download'
import { useI18n } from '../lib/i18n'
import { reportCsv } from '../lib/reports-csv'
import { cn } from '../lib/utils'

function Target({ met }: { met: boolean | null }) {
  const { t } = useI18n()
  return (
    <span
      className={cn(
        'chip border-transparent',
        met === true && 'bg-[var(--success-bg)] text-[var(--success)]',
        met === false && 'bg-[var(--danger-bg)] text-destructive',
      )}
    >
      {met === null ? t('无数据', 'No data') : met ? t('达标', 'Met') : t('未达标', 'Missed')}
    </span>
  )
}

function uptime(value: number | null) {
  if (value === null) return '—'
  if (value > 99.9999 && value < 100) return '>99.9999%'
  if (value > 0 && value < 0.0001) return '<0.0001%'
  return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 }) + '%'
}

function Measures({ data, overall = false }: { data: ReportTotals; overall?: boolean }) {
  const { t, duration } = useI18n()
  function elapsed(ms: number | null) {
    if (ms === null) return '—'
    const value = Math.abs(ms)
    return (ms < 0 ? '−' : '') + (value > 0 && value < 1000 ? value + ' ms' : duration(value))
  }
  const measures = [
    {
      label: overall ? t('整体可用率', 'Overall uptime') : t('可用率', 'Uptime'),
      value: uptime(data.uptime),
      detail: <Target met={data.metTarget} />,
    },
    {
      label: t('成功检测', 'Passed checks'),
      value: data.successes.toLocaleString(),
      detail: t(`共 ${data.samples.toLocaleString()} 次`, `${data.samples.toLocaleString()} total`),
    },
    {
      label: t('故障时长', 'Incident duration'),
      value: elapsed(data.budgetMs === null ? null : data.downtimeMs),
      detail: t(
        `${data.incidents} 起故障`,
        data.incidents === 1 ? '1 incident' : `${data.incidents} incidents`,
      ),
    },
    {
      label: t('剩余错误预算', 'Budget remaining'),
      value: elapsed(data.remainingMs),
      detail: t('总预算 ', 'Budget ') + elapsed(data.budgetMs),
      overrun: data.remainingMs !== null && data.remainingMs < 0,
    },
  ]
  return (
    <dl className={cn('grid min-w-0 grid-cols-2 gap-3 md:grid-cols-4', overall ? 'lg:gap-4' : 'flex-1')}>
      {measures.map(({ label, value, detail, overrun }) => (
        <div
          key={label}
          className={cn('grid min-w-0 content-start gap-1', overall && 'panel inset gap-2')}
        >
          <dt className="eyebrow">{label}</dt>
          <dd
            className={cn(
              'font-semibold tracking-tight [overflow-wrap:anywhere]',
              overall && 'text-xl xl:text-2xl',
              overrun && 'text-destructive',
            )}
          >
            {value}
          </dd>
          <dd className="subtle">{detail}</dd>
        </div>
      ))}
    </dl>
  )
}

function Report({ data }: { data: MonthlyReport }) {
  const { t } = useI18n()
  const [limit, setLimit] = useState(50)
  const measured = data.services.filter((s) => s.samples > 0)
  const met = measured.filter((s) => s.metTarget).length
  const cutoff = new Date(data.to).toISOString().slice(0, 19).replace('T', ' ') + ' UTC'
  return (
    <>
      <div className="spread">
        <h2 className="title">
          {data.month} · SLA {data.target}%
        </h2>
        <span className="subtle">
          {data.inProgress
            ? t('当月截至 ', 'As of ') + cutoff
            : t('完整自然月 · UTC', 'Full calendar month · UTC')}
        </span>
      </div>
      {data.retentionLimited && (
        <p className="rounded-md bg-[var(--warn-bg)] px-4 py-3 text-[13px] text-[var(--warn)]">
          {t(
            '该月超出日汇总的 730 天保留范围，数据可能不完整。',
            'This month extends beyond the 730-day retention window. Daily totals may be incomplete.',
          )}
        </p>
      )}
      {!data.services.length ? (
        <Empty title={t('该月没有服务', 'No services in this month')} />
      ) : (
        <>
          <Measures data={data.overall} overall />
          <p className="subtle">
            {t(
              '达标按成功检测占比判断。时间预算按本月服务已存在的时长和目标计算，扣除故障时长（含性能下降）后，负数表示超支。整体时长为各服务之和。',
              'SLA status uses the share of successful checks. The time budget covers the part of the month each service has existed. Incidents, including degraded performance, reduce it. Negative values show overruns. Durations are summed across services.',
            )}
          </p>
          <section className="panel divide-y">
            <div className="spread px-4 py-4 sm:px-5">
              <h2 className="title">{t('服务明细', 'Service breakdown')}</h2>
              <p className="subtle">
                {t(
                  `${met} / ${measured.length} 个服务达标 · ${data.services.length - measured.length} 个无数据`,
                  `${met} of ${measured.length} services met SLA · ${data.services.length - measured.length} without data`,
                )}
              </p>
            </div>
            {data.services.slice(0, limit).map((service) => (
              <article
                key={service.monitorId}
                className="inset flex flex-col gap-3 hover:bg-sidebar lg:flex-row lg:items-center"
              >
                <Link
                  className="link min-w-0 [overflow-wrap:anywhere] lg:w-1/5"
                  to={'/monitors/' + service.monitorId}
                >
                  {service.name}
                </Link>
                <Measures data={service} />
              </article>
            ))}
            {limit < data.services.length && (
              <div className="flex justify-center py-3">
                <Button variant="ghost" onClick={() => setLimit(limit + 50)}>
                  {t('显示更多', 'Show more')}
                </Button>
              </div>
            )}
          </section>
        </>
      )}
    </>
  )
}

export function Reports() {
  const { t } = useI18n()
  const current = new Date().toISOString().slice(0, 7)
  const [month, setMonth] = useState(current)
  const [target, setTarget] = useState('99.9')
  const [applied, setApplied] = useState({ month, target })
  const dirty = month !== applied.month || target !== applied.target
  const path = '/reports/monthly?' + new URLSearchParams(applied)
  const query = useData<MonthlyReport>(path)
  const data = canKeepData(query.error) ? query.data : undefined
  function download() {
    if (!data) return
    downloadFile(
      new Blob([reportCsv(data)], { type: 'text/csv;charset=utf-8' }),
      `pulse-sla-${data.month}-${data.target}.csv`,
    )
  }
  return (
    <>
      <Heading title={t('SLA 月报', 'SLA reports')}>
        <Button
          variant="outline"
          onClick={download}
          disabled={dirty || query.isFetching || !!query.error || !data?.services.length}
        >
          <Download />
          {t('导出 CSV', 'Export CSV')}
        </Button>
      </Heading>
      <form
        className="panel inset grid items-end gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,10rem)_auto] sm:justify-start"
        onSubmit={(event) => {
          event.preventDefault()
          const normalized = String(Number(target))
          setTarget(normalized)
          if (month !== applied.month || normalized !== applied.target)
            setApplied({ month, target: normalized })
          else void query.refetch()
        }}
      >
        <Field label={t('月份 (UTC)', 'Month (UTC)')}>
          <Input
            type="month"
            min="1970-01"
            max={current}
            required
            value={month}
            onChange={(e) => setMonth(e.target.value)}
          />
        </Field>
        <Field label={t('SLA 目标 (%)', 'SLA target (%)')}>
          <Input
            type="number"
            min="0.0001"
            max="100"
            step="0.0001"
            required
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          />
        </Field>
        <Button type="submit" disabled={query.isFetching}>
          {!dirty && <RefreshCw className={query.isFetching ? 'animate-spin' : ''} />}
          {dirty ? t('应用', 'Apply') : t('刷新', 'Refresh')}
        </Button>
      </form>
      <Failure error={query.error} />
      {data ? <Report key={data.month} data={data} /> : !query.error && <Loading />}
    </>
  )
}
