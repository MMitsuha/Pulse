import { useState, useEffect } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation } from '@tanstack/react-query'
import {
  CircleAlert,
  CircleCheck,
  Clock3,
  CheckCheck,
  Download,
  Eye,
  Inbox,
  LoaderCircle,
  Search,
} from 'lucide-react'
import { levels, type Incident, type IncidentEntry, type IncidentCounts } from '@pulse/types'
import { useData, useUser, request, invalidate } from '../lib/api'
import { downloadFile } from '../lib/download'
import { useI18n } from '../lib/i18n'
import { Heading, Empty, Loading, Failure, Modal, PageTabs } from '../components/common'
import { Level, messages } from '../components/monitor-status'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { IncidentNote } from '../components/incident-note'
import { useLogPage, LogPager, queryPath } from '../components/log-pager'
import { Deliveries } from './notifications/deliveries'

const stages = {
  open: { zh: '处理中', en: 'Open', icon: CircleAlert, color: 'var(--danger)' },
  acknowledged: { zh: '已确认', en: 'Acknowledged', icon: Eye, color: 'var(--warn)' },
  resolved: { zh: '已解决', en: 'Resolved', icon: CircleCheck, color: 'var(--success)' },
}
function IncidentState({ item }: { item: Incident }) {
  const { lang } = useI18n()
  const s = stages[item.status]
  return (
    <span className="row shrink-0 text-[13px] font-medium" style={{ color: s.color }}>
      <s.icon size={15} />
      {s[lang]}
    </span>
  )
}
function IncidentReportDownload({ id }: { id: string }) {
  const { t, lang } = useI18n()
  const download = useMutation({
    async mutationFn() {
      const report = await request<{ markdown: string; truncated: Record<string, boolean> }>(
        '/incidents/' + id + '/report?lang=' + lang,
      )
      downloadFile(
        new Blob([report.markdown], { type: 'text/markdown;charset=utf-8' }),
        'pulse-incident-' + id + '.md',
      )
      return Object.values(report.truncated).some(Boolean)
    },
  })
  return (
    <div className="grid gap-2">
      <div className="row flex-wrap">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={download.isPending}
          onClick={() => download.mutate()}
        >
          {download.isPending ? <LoaderCircle className="animate-spin" /> : <Download />}
          {t('下载复盘报告', 'Download report')}
        </Button>
        <span className="subtle">
          {t(
            'Markdown · 含内部备注，分享前请检查',
            'Markdown · Includes internal notes. Review before sharing.',
          )}
        </span>
      </div>
      {download.isSuccess && (
        <span className="subtle" role="status">
          {download.data
            ? t(
                '已开始下载。部分记录已截断，详见报告。',
                'Download started. Truncated sections are marked in the report.',
              )
            : t('已开始下载报告。', 'Report download started.')}
        </span>
      )}
      <Failure error={download.error} />
    </div>
  )
}
function IncidentDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, lang, time, duration } = useI18n()
  const user = useUser()
  const { data: i, error } = useData<Incident & { history: IncidentEntry[] }>(
    '/incidents/' + id,
    true,
    10000,
  )
  const mutation = useMutation({
    mutationFn: (action: string) => request('/incidents/' + id + '/' + action, 'POST', {}),
    onSuccess: () => invalidate('/incidents', '/deliveries'),
  })
  const names: Record<string, string> = {
    note: t('内部备注', 'Internal note'),
    template_error: t('模板不可用，已使用内置消息', 'Template failed, used built-in message'),
    opened: t('故障开始', 'Opened'),
    acknowledged: t('已确认', 'Acknowledged'),
    recovered: t('服务恢复', 'Recovered'),
    resolved: t('手动解决', 'Resolved manually'),
    changed: t('状态变化', 'Status changed'),
    muted: t('Telegram 静默', 'Muted via Telegram'),
    suspended: t('暂停告警', 'Alert suspended'),
  }
  return (
    <Modal wide title={i?.monitorName ?? t('故障详情', 'Incident details')} onClose={onClose}>
      <Failure error={error ?? mutation.error} />
      {i ? (
        <>
          <div className="spread">
            <div className="row">
              <IncidentState item={i} />
              <Level level={i.severity} />
            </div>
            <Link onClick={onClose} className="link" to={'/monitors/' + i.monitorId}>
              {t('查看监控', 'View monitor')}
            </Link>
          </div>
          <div className="rounded-lg border bg-muted p-4">
            <p className="font-medium">{messages(i.message, lang)}</p>
            <p className="subtle mt-1">
              {time(i.startedAt)} ·{' '}
              {duration(Math.max(0, (i.endedAt ?? Date.now()) - (i.firstFailureAt ?? i.startedAt)))}
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            {(
              [
                [t('首次异常', 'First failure'), i.firstFailureAt],
                [t('检测到故障', 'Detected'), i.startedAt],
                [t('首次通知送达', 'First notified'), i.notifiedAt],
                [t('确认时间', 'Acknowledged'), i.acknowledgedAt],
                [t('恢复时间', 'Recovered'), i.recoveredAt],
                [t('关闭时间', 'Closed'), i.endedAt],
              ] as const
            ).map(([label, v]) => (
              <div key={label}>
                <dt className="subtle">{label}</dt>
                <dd>{time(v)}</dd>
              </div>
            ))}
          </dl>
          {i.mutedUntil && i.mutedUntil > Date.now() && i.status === 'open' && (
            <p className="subtle">{t('静默至 ', 'Muted until ') + time(i.mutedUntil)}</p>
          )}
          <IncidentReportDownload id={i.id} />
          {i.status !== 'resolved' && user.role !== 'viewer' && (
            <div className="row flex-wrap">
              {i.status === 'open' && (
                <Button
                  variant="outline"
                  disabled={mutation.isPending}
                  onClick={() => mutation.mutate('acknowledge')}
                >
                  <Eye />
                  {t('确认并停止提醒', 'Acknowledge & stop reminders')}
                </Button>
              )}
              <Button disabled={mutation.isPending} onClick={() => mutation.mutate('resolve')}>
                <CheckCheck />
                {t('解决故障', 'Resolve incident')}
              </Button>
            </div>
          )}
          {user.role !== 'viewer' && <IncidentNote id={id} />}
          <h3 className="title">{t('时间线', 'Timeline')}</h3>
          <ol className="ml-2 grid gap-4 border-l pl-5">
            {i.history.map((h) => (
              <li key={h.id} className="relative text-[13px]">
                <span className="absolute top-1.5 -left-[25.5px] size-2.5 rounded-full border-2 border-background bg-primary" />
                <div className="spread">
                  <span className="font-medium">
                    {names[h.kind] ?? h.kind}
                    {h.author && ' · ' + h.author}
                  </span>
                  <span className="text-xs text-muted-foreground">{time(h.at)}</span>
                </div>
                <p className="subtle whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {h.kind === 'note' ? h.detail : messages(h.detail, lang)}
                </p>
              </li>
            ))}
          </ol>
          <h3 className="title">{t('通知记录', 'Notifications')}</h3>
          <Deliveries incidentId={i.id} />
        </>
      ) : (
        !error && <Loading />
      )}
    </Modal>
  )
}
export function IncidentList({ monitorId, recent = false }: { monitorId?: string; recent?: boolean }) {
  const { t, lang, time, duration } = useI18n()
  const [state, setState] = useState('all'),
    [search, setSearch] = useState(''),
    [id, setId] = useState('')
  const [severity, setSeverity] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(search.trim()), 200)
    return () => window.clearTimeout(timer)
  }, [search])
  const filters = { monitorId, severity, q: query }
  const counts = useData<IncidentCounts>(
    queryPath('/incidents/counts', filters),
    !recent && !monitorId,
    20000,
  )
  const { rows, error, pager } = useLogPage<Incident>(
    queryPath('/incidents', { ...filters, status: state === 'all' ? '' : state }),
    (i) => i.startedAt,
    20000,
    recent ? 5 : 50,
  )
  return (
    <div className="stack">
      {!recent && !monitorId && (
        <>
          <Failure error={counts.error && !error ? counts.error : null} />
          <PageTabs
            value={state}
            items={[
              ['all', t('全部', 'All')],
              ...Object.entries(stages).map(([k, s]): [string, string] => [
                k,
                s[lang] + (counts.data ? ' ' + counts.data[k as keyof IncidentCounts] : ''),
              ]),
            ]}
            onChange={setState}
          />
          <div className="row flex-wrap">
            <div className="relative min-w-40 flex-1 sm:max-w-xs">
              <Search size={16} className="absolute top-2.5 left-3 text-muted-foreground" />
              <Input
                type="search"
                maxLength={120}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('按服务名称查找', 'Search by service')}
                aria-label={t('搜索故障', 'Search incidents')}
                className="pl-9"
              />
            </div>
            <select
              className="control w-auto"
              aria-label={t('故障等级', 'Incident severity')}
              value={severity}
              onChange={(e) => setSeverity(e.target.value)}
            >
              <option value="">{t('全部等级', 'All severities')}</option>
              {levels.map((level) => (
                <option key={level} value={level}>
                  {
                    {
                      Critical: t('严重', 'Critical'),
                      Warning: t('警告', 'Warning'),
                      Info: t('信息', 'Info'),
                    }[level]
                  }
                </option>
              ))}
            </select>
          </div>
        </>
      )}
      <Failure error={error} />
      {!rows ? (
        !error && <Loading />
      ) : !rows.length ? (
        <Empty icon={<Inbox />} title={t('没有故障记录', 'No incidents')} />
      ) : (
        <section className={recent ? 'divide-y' : 'panel divide-y'}>
          {rows.map((i) => (
            <button
              className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-4 text-left hover:bg-muted"
              key={i.id}
              onClick={() => setId(i.id)}
            >
              <div className="min-w-0 flex-1 basis-48">
                <div className="row">
                  <strong className="truncate font-medium">{i.monitorName}</strong>
                  <Level level={i.severity} />
                </div>
                <p className="subtle mt-1 truncate">{messages(i.message, lang)}</p>
              </div>
              <div className="row flex-wrap gap-4">
                <div className="text-right text-xs text-muted-foreground">
                  <div className="row gap-1">
                    <Clock3 size={13} />
                    {duration(
                      Math.max(0, (i.endedAt ?? Date.now()) - (i.firstFailureAt ?? i.startedAt)),
                    )}
                  </div>
                  <div className="mt-1">{time(i.startedAt)}</div>
                </div>
                <IncidentState item={i} />
              </div>
            </button>
          ))}
        </section>
      )}
      {!recent && <LogPager pager={pager} />}
      {id && <IncidentDetail id={id} onClose={() => setId('')} />}
    </div>
  )
}
function ResponseMetrics() {
  const { t, duration } = useI18n()
  const { data, error } = useData<Record<string, number | null>>('/incidents/metrics', true, 60000)
  if (!data?.total) return <Failure error={error} />
  const items = [
    ['mttdMs', t('平均发现时间', 'MTTD')],
    ['mttaMs', t('平均确认时间', 'MTTA')],
    ['mttrMs', t('平均恢复时间', 'MTTR')],
    ['notificationDelayMs', t('通知延迟', 'Delivery delay')],
    ['ackRate', t('确认率', 'Acknowledged')],
    ['autoRecoveryRate', t('自动恢复率', 'Auto-recovered')],
  ]
  return (
    <section className="panel p-4">
      <h2 className="eyebrow mb-3">
        {t('近 30 天', 'Last 30 days')} · {data.total} {t('起故障', 'incidents')}
      </h2>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {items.map(([k, label]) => (
          <div key={k}>
            <dt className="subtle">{label}</dt>
            <dd className="font-semibold">
              {data[k] == null ? '—' : k.endsWith('Ms') ? duration(data[k]!) : data[k] + '%'}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}
export function Incidents() {
  const { t } = useI18n()
  return (
    <>
      <Heading title={t('故障事件', 'Incidents')} />
      <ResponseMetrics />
      <IncidentList />
    </>
  )
}
