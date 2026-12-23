import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRight, Activity, MonitorCheck, CircleCheck, TriangleAlert, Timer } from 'lucide-react'
import { states, type Monitor, type Period, type OverviewData } from '@pulse/types'
import { Heading, Failure, Loading } from '../components/common'
import { Metrics } from '../components/metrics'
import { Percentiles } from '../components/percentiles'
import { System } from '../components/system'
import { HistoryPanel, Range } from '../components/history'
import { State, Strip, statusInfo } from '../components/monitor-status'
import { useI18n } from '../lib/i18n'
import { canKeepData, useData, useUser } from '../lib/api'
import { number } from '../lib/utils'
import { IncidentList } from './incidents'
import { AddMonitor } from './monitors/editor'
import { MonitorLink } from './monitors/list'

function ServiceBreakdown({ data }: { data: OverviewData }) {
  const { t, lang } = useI18n()
  return (
    <section className="panel flex flex-col gap-5 p-5">
      <div className="spread">
        <h2 className="title">{t('服务状态', 'Service status')}</h2>
        <span className="subtle">
          {data.total} {t('个服务', 'services')}
        </span>
      </div>
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-muted">
        {states.map((status) =>
          data.counts[status] > 0 ? (
            <span
              key={status}
              title={statusInfo[status][lang] + ' ' + data.counts[status]}
              style={{ flex: data.counts[status], background: statusInfo[status].bar }}
            />
          ) : null,
        )}
      </div>
      <div className="flex flex-1 flex-col justify-between gap-3">
        {states.map((status) => {
          const info = statusInfo[status]
          return (
            <Link
              key={status}
              to="/monitors"
              search={{ status }}
              className="spread group -mx-2 rounded-md px-2 py-1 text-[13px] hover:bg-muted"
            >
              <span className="row text-muted-foreground group-hover:text-foreground">
                <info.icon size={15} style={{ color: info.color }} />
                {info[lang]}
              </span>
              <span className="row">
                <strong className="font-medium">{data.counts[status]}</strong>
                <ArrowRight size={13} className="text-muted-foreground group-hover:text-foreground" />
              </span>
            </Link>
          )
        })}
      </div>
    </section>
  )
}
function Services({ monitors }: { monitors: Monitor[] }) {
  const { t } = useI18n()
  const ranking = { DOWN: 0, DEGRADED: 1, PENDING: 2, MAINTENANCE: 3, UP: 4, PAUSED: 5 }
  const rows = [...monitors]
    .sort((a, b) => ranking[a.status] - ranking[b.status] || b.changedAt - a.changedAt)
    .slice(0, 6)
  return (
    <section className="panel min-w-0">
      <div className="spread border-b px-5 py-4">
        <h2 className="title row">
          <MonitorCheck size={17} />
          {t('监控动态', 'Monitor activity')}
        </h2>
        <Link to="/monitors" className="row link text-[13px]">
          {t('查看全部', 'View all')}
          <ArrowRight size={14} />
        </Link>
      </div>
      <div className="divide-y px-5">
        {rows.map((m) => (
          <div
            key={m.id}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(125px,0.75fr)_64px_95px]"
          >
            <div className="min-w-0">
              <MonitorLink monitor={m} />
              <div className="text-xs text-muted-foreground uppercase">{m.provider}</div>
            </div>
            <div className="hidden sm:block">
              <Strip recent={m.recent} />
            </div>
            <span className="hidden text-right text-[13px] sm:block">{number(m.latencyMs, ' ms')}</span>
            <div className="justify-self-end">
              <State status={m.status} failures={m.failures} threshold={m.failureThreshold} />
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
export function Overview() {
  const { t } = useI18n()
  const [range, setRange] = useState<Period>('24h'),
    [latency, setLatency] = useState(false)
  const { data, error } = useData<OverviewData>('/overview?range=' + range, true, 30000)
  const list = useData<Monitor[]>('/monitors', true, 30000)
  const write = useUser().role !== 'viewer'
  const failure = error ?? list.error
  if (!data || !list.data || !canKeepData(failure))
    return failure ? <Failure error={failure} /> : <Loading />
  return (
    <>
      <Heading title={t('概览', 'Overview')}>
        <Range range={range} set={setRange} />
        {write && <AddMonitor />}
      </Heading>
      <Failure error={failure} />
      <Metrics
        items={[
          [t('在线服务', 'Services up'), data.counts.UP, CircleCheck, 'var(--success)'],
          [t('故障服务', 'Services down'), data.counts.DOWN, TriangleAlert, 'var(--danger)'],
          [t('整体可用率', 'Overall uptime'), number(data.uptime, '%', 2), Activity, 'var(--chart)'],
          [t('平均响应时间', 'Avg. response'), number(data.latencyMs, ' ms'), Timer],
        ]}
      />
      <Percentiles range={range} />
      <div className="grid min-w-0 gap-5 xl:grid-cols-[minmax(0,2.2fr)_minmax(265px,1fr)]">
        <HistoryPanel history={data} range={range} latency={latency} setLatency={setLatency} />
        <ServiceBreakdown data={data} />
        <section className="panel min-w-0">
          <div className="spread border-b px-5 py-4">
            <h2 className="title">{t('近期故障事件', 'Recent incidents')}</h2>
            <Link className="link row text-[13px]" to="/incidents">
              {t('查看全部', 'View all')}
              <ArrowRight size={14} />
            </Link>
          </div>
          <IncidentList recent />
        </section>
        <System />
        {list.data.length > 0 && (
          <div className="xl:col-span-2">
            <Services monitors={list.data} />
          </div>
        )}
      </div>
    </>
  )
}
