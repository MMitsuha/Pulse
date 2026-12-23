import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import { CalendarClock, CircleAlert, Globe, RefreshCw } from 'lucide-react'
import {
  statusHistoryDays,
  statusSlugSchema,
  type PublicStatusPage,
  type Status,
  type StatusNotice,
} from '@pulse/types'
import { Preferences } from '../../components/brand'
import { Empty, IconButton, Loading } from '../../components/common'
import { statusInfo } from '../../components/monitor-status'
import { Button } from '../../components/ui/button'
import { ApiError, request } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { PageMark } from './common'
import { Legend, ServiceRow, TimeRange } from './timeline'

function phase(n: StatusNotice, now: number): 'scheduled' | 'active' | 'closed' {
  if (n.startsAt > now) return 'scheduled'
  return n.endsAt !== null && n.endsAt <= now ? 'closed' : 'active'
}

function Summary({ page }: { page: PublicStatusPage }) {
  const { t } = useI18n()
  const services = page.groups.flatMap((g) => g.services)
  const live = page.notices.filter((n) => phase(n, page.asOf) === 'active')
  const down = services.some((s) => s.status === 'DOWN')
  const incident =
    live.some((n) => n.kind === 'incident') ||
    services.some((s) => s.incidents.some((i) => i.endsAt === null))
  const maintenance =
    live.some((n) => n.kind === 'maintenance') || services.some((s) => s.status === 'MAINTENANCE')
  const has = (status: Status) => services.some((s) => s.status === status)
  function overall(): [Status, string] {
    if (down) return ['DOWN', t('服务出现中断', 'Service disruption')]
    if (incident) return ['DEGRADED', t('存在进行中的故障', 'Incident in progress')]
    if (has('DEGRADED')) return ['DEGRADED', t('部分服务性能下降', 'Degraded service performance')]
    if (maintenance) return ['MAINTENANCE', t('正在维护', 'Maintenance in progress')]
    if (has('PENDING')) return ['PENDING', t('等待检测结果', 'Awaiting check results')]
    if (has('PAUSED')) return ['PAUSED', t('有服务暂停检测', 'Some checks are paused')]
    return ['UP', t('所有服务运行正常', 'All systems operational')]
  }
  if (!services.length && !live.length) return null
  const [status, label] = overall()
  const { icon: Icon, color, bg } = statusInfo[status]
  const up = services.filter((s) => s.status === 'UP').length
  return (
    <div
      role="status"
      className="spread rounded-xl px-4 py-4 sm:px-6 sm:py-5"
      style={{ color, backgroundColor: bg }}
    >
      <h2 className="row gap-3 text-lg font-semibold tracking-tight sm:text-xl">
        <Icon size={24} />
        {label}
      </h2>
      {!!services.length && (
        <span className="text-sm font-medium">
          {up} / {services.length}{' '}
          {t('项服务正常', services.length === 1 ? 'service up' : 'services up')}
        </span>
      )}
    </div>
  )
}

function Notices({ page }: { page: PublicStatusPage }) {
  const { t } = useI18n()
  if (!page.notices.length) return null
  const ordered = page.notices.map((notice) => ({ notice, state: phase(notice, page.asOf) }))
  const order = { active: 0, scheduled: 1, closed: 2 }
  ordered.sort(
    (a, b) =>
      order[a.state] - order[b.state] ||
      (a.state === 'scheduled'
        ? a.notice.startsAt - b.notice.startsAt
        : b.notice.startsAt - a.notice.startsAt),
  )
  return (
    <section className="stack gap-3">
      <h2 className="title">{t('公告', 'Announcements')}</h2>
      <div className="panel divide-y">
        {ordered.map(({ notice: n, state }, i) => {
          const maintenance = n.kind === 'maintenance'
          const Icon = maintenance ? CalendarClock : CircleAlert
          const status =
            state === 'scheduled'
              ? t('已计划', 'Scheduled')
              : state === 'active'
                ? t('进行中', 'In progress')
                : maintenance
                  ? t('已完成', 'Completed')
                  : t('已解决', 'Resolved')
          return (
            <article className="flex min-w-0 gap-3 p-4 sm:p-5" key={i}>
              <Icon
                size={18}
                className="mt-1"
                style={{
                  color:
                    state === 'closed'
                      ? 'var(--muted-foreground)'
                      : maintenance
                        ? 'var(--chart)'
                        : 'var(--danger)',
                }}
              />
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <div className="spread gap-2">
                  <h3 className="font-semibold">{n.title}</h3>
                  <span className="chip">
                    {maintenance ? t('维护', 'Maintenance') : t('故障', 'Incident')} · {status}
                  </span>
                </div>
                {n.body && <p className="mt-2 leading-6 whitespace-pre-wrap">{n.body}</p>}
                <p className="subtle mt-1.5">
                  <TimeRange start={n.startsAt} end={n.endsAt} />
                </p>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}

function Services({ page }: { page: PublicStatusPage }) {
  const { t } = useI18n()
  if (!page.groups.length)
    return (
      <div className="panel">
        <Empty
          icon={<Globe />}
          title={t('暂无公开服务', 'No public services yet')}
          description={t(
            '此页面目前没有可显示的监控。',
            'There are no service checks to display on this page.',
          )}
        />
      </div>
    )
  return (
    <section className="stack gap-4">
      <div className="spread">
        <h2 className="title">
          {t('服务状态', 'Service status')}{' '}
          <span className="ml-1 text-[13px] font-normal text-muted-foreground">
            {t('近 ' + statusHistoryDays + ' 天可用率', statusHistoryDays + '-day uptime')}
          </span>
        </h2>
        <Legend />
      </div>
      {page.groups.map((group) => (
        <section key={group.name} className="panel min-w-0 overflow-hidden">
          <h3 className="row border-b bg-sidebar px-4 py-3 font-semibold [overflow-wrap:anywhere] sm:px-6">
            <span
              className="h-4 w-1 shrink-0 rounded-full"
              style={{ backgroundColor: page.themeColor }}
            />
            {group.name}
          </h3>
          <div className="divide-y">
            {group.services.map((service, index) => (
              <ServiceRow key={index} service={service} asOf={page.asOf} />
            ))}
          </div>
        </section>
      ))}
    </section>
  )
}

export function PublicStatus() {
  const { slug } = useParams({ strict: false })
  const { t, time } = useI18n()
  const valid = statusSlugSchema.safeParse(slug).success
  const path = '/public/status/' + encodeURIComponent(slug ?? '')
  const query = useQuery({
    queryKey: [path],
    queryFn: () => request<PublicStatusPage>(path),
    enabled: valid,
    gcTime: 0,
    staleTime: 0,
    retry: false,
    refetchInterval: 30000,
  })
  // A refresh returning 404 must immediately hide any previously published data.
  const page = valid && !query.error ? query.data : undefined
  const missing = !valid || (query.error instanceof ApiError && query.error.status === 404)
  const title = page?.title ?? t('服务状态', 'Service status')
  useEffect(() => {
    document.title = title
  }, [title])
  const refresh = () => void query.refetch()
  return (
    <div
      className="min-h-dvh border-t-4"
      style={{ borderTopColor: page?.themeColor ?? 'var(--border)' }}
    >
      <main className="mx-auto flex w-full max-w-[900px] min-w-0 flex-col gap-6 px-4 pt-6 pb-12 sm:gap-8 sm:px-8 sm:pt-12">
        <header className="stack gap-3">
          <div className="spread gap-2">
            <div className="row min-w-0 flex-1 gap-3">
              {page && <PageMark page={page} large />}
              <h1 className="min-w-0 text-[23px] leading-tight font-semibold tracking-tight [overflow-wrap:anywhere] sm:text-[28px]">
                {title}
              </h1>
            </div>
            <Preferences />
          </div>
          {page?.description && (
            <p className="leading-6 whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">
              {page.description}
            </p>
          )}
        </header>
        {missing || query.error ? (
          <section className="panel" role="alert">
            <Empty
              icon={<Globe />}
              title={
                missing
                  ? t('状态页不可用', 'Page unavailable')
                  : t('无法加载服务状态', 'Unable to load service status')
              }
              description={
                missing
                  ? t('页面不存在或尚未发布。', 'This page does not exist or is unpublished.')
                  : t('请检查网络连接并稍后重试。', 'Check your connection and try again.')
              }
            >
              {valid && (
                <Button variant="outline" disabled={query.isFetching} onClick={refresh}>
                  <RefreshCw />
                  {t('重试', 'Try again')}
                </Button>
              )}
            </Empty>
          </section>
        ) : !page ? (
          <Loading />
        ) : (
          <>
            <Summary page={page} />
            <Notices page={page} />
            <Services page={page} />
            <footer className="spread border-t pt-4 text-xs text-muted-foreground">
              <div className="row flex-wrap">
                <span>
                  {t('更新于 ', 'Updated ')}
                  {time(page.asOf, true)} · {t('每 30 秒刷新', 'Refreshes every 30 seconds')}
                </span>
                <IconButton
                  label={t('立即刷新', 'Refresh now')}
                  onClick={refresh}
                  disabled={query.isFetching}
                >
                  <RefreshCw className={query.isFetching ? 'animate-spin' : ''} />
                </IconButton>
              </div>
              <span>
                {t('公告与事件使用本地时间', 'Event times are local')} ·{' '}
                {Intl.DateTimeFormat().resolvedOptions().timeZone}
              </span>
            </footer>
          </>
        )}
      </main>
    </div>
  )
}
