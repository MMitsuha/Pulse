import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Clock3, RefreshCw, Search, ShieldCheck } from 'lucide-react'
import {
  compareCertificateExpiry,
  type CertificateBand,
  type CertificateOverview,
  type CertificateSummary,
} from '@pulse/types'
import { Empty, Failure, Heading, Loading } from '../components/common'
import { State } from '../components/monitor-status'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { canKeepData, useData } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { cn } from '../lib/utils'

const bands = ['expired', '7d', '14d', '30d', 'later', 'unknown'] as const
const colors: Record<CertificateBand, string> = {
  expired: 'var(--danger)',
  '7d': 'var(--danger)',
  '14d': 'var(--warn)',
  '30d': 'var(--chart)',
  later: 'var(--success)',
  unknown: 'var(--muted-foreground)',
}
const columns = 'md:grid-cols-[minmax(0,1.4fr)_1fr_1.1fr_1.1fr]'
const pageSize = 40

function CertificateRow({ item }: { item: CertificateSummary }) {
  const { t, time } = useI18n()
  const days = item.remainingDays
  const remaining = item.confirmedExpired
    ? t('已过期', 'Expired')
    : days === null
      ? t('未知', 'Unknown')
      : days < 0
        ? t('估计已过期', 'Likely expired')
        : days === 0
          ? t('不足 1 天', '< 1 day')
          : t(days + ' 天', days === 1 ? '1 day' : days + ' days')
  return (
    <article
      className={cn(
        'grid grid-cols-2 items-start gap-4 px-4 py-4 hover:bg-sidebar sm:px-5 md:items-center',
        columns,
      )}
    >
      <div className="min-w-0">
        <Link to={'/monitors/' + item.id} className="link block [overflow-wrap:anywhere]">
          {item.name}
        </Link>
        <div className="row mt-1.5 flex-wrap">
          <State status={item.status} />
          {item.group && (
            <span className="subtle truncate" title={item.group}>
              {item.group}
            </span>
          )}
        </div>
      </div>
      <div className="min-w-0">
        <div className="eyebrow md:hidden">{t('预计剩余期限', 'Estimated time left')}</div>
        <strong
          className="text-base font-semibold"
          style={{ color: item.stale && item.band === 'later' ? undefined : colors[item.band] }}
        >
          {remaining}
        </strong>
        {item.stale && (
          <div className="row mt-1 gap-1 text-xs text-[var(--warn)]">
            <Clock3 size={13} />
            {t('数据陈旧', 'Stale data')}
          </div>
        )}
      </div>
      <div className="min-w-0">
        <div className="eyebrow md:hidden">{t('最近获取证书信息', 'Last observation')}</div>
        <div className="text-[13px]">{time(item.observedAt)}</div>
        {item.confirmedExpired ? (
          <div className="subtle mt-1">{t('检测时已过期', 'Expired at check')}</div>
        ) : item.certificateDays !== null ? (
          <div className="subtle mt-1">
            {t(
              '当时剩余 ' + item.certificateDays + ' 天',
              item.certificateDays + (item.certificateDays === 1 ? ' day' : ' days') + ' at check',
            )}
          </div>
        ) : null}
      </div>
      <div className="min-w-0">
        <div className="eyebrow md:hidden">{t('最近检测', 'Last check')}</div>
        <div className="text-[13px]">{time(item.checkedAt)}</div>
        <div className={cn('subtle mt-1', item.checkOk === false && 'text-destructive')}>
          {item.checkOk === null
            ? t('暂无记录', 'No checks')
            : item.checkOk
              ? t('检测通过', 'Passed')
              : t('检测失败', 'Check failed')}
        </div>
      </div>
    </article>
  )
}

export function Certificates() {
  const { t, time } = useI18n()
  const { data, error, isFetching, refetch } = useData<CertificateOverview>('/certificates', true, 30000)
  const [search, setSearch] = useState('')
  const [band, setBand] = useState<CertificateBand>()
  const [condition, setCondition] = useState('')
  const [sort, setSort] = useState('asc')
  const [page, setPage] = useState(0)
  if (!data || !canKeepData(error)) return error ? <Failure error={error} /> : <Loading />

  const labels: Record<CertificateBand, string> = {
    expired: t('已过期', 'Expired'),
    '7d': t('7 天内', '≤ 7 days'),
    '14d': t('8–14 天', '8–14 days'),
    '30d': t('15–30 天', '15–30 days'),
    later: t('超过 30 天', '> 30 days'),
    unknown: t('期限未知', 'Unknown'),
  }
  const query = search.trim().toLowerCase()
  const matching = data.certificates.filter(
    (item) =>
      (!query || (item.name + ' ' + item.group).toLowerCase().includes(query)) &&
      (!condition ||
        (condition === 'failed' && item.checkOk === false) ||
        (condition === 'stale' && item.stale) ||
        condition === item.status),
  )
  const list = matching.filter((item) => !band || item.band === band)
  if (sort === 'desc') list.sort((a, b) => compareCertificateExpiry(a, b, true))
  const pages = Math.ceil(list.length / pageSize)
  const current = Math.max(0, Math.min(page, pages - 1))
  const visible = list.slice(current * pageSize, (current + 1) * pageSize)
  if (page !== current) setPage(current)
  function clear() {
    setSearch('')
    setBand(undefined)
    setCondition('')
    setPage(0)
  }
  return (
    <>
      <Heading
        title={t('证书到期', 'Certificates')}
        description={t(
          '共 ' + data.certificates.length + ' 个 SSL/TLS 监控 · 更新于 ' + time(data.asOf),
          data.certificates.length +
            (data.certificates.length === 1 ? ' SSL/TLS monitor' : ' SSL/TLS monitors') +
            ' · Updated ' +
            time(data.asOf),
        )}
      >
        <Button variant="outline" disabled={isFetching} onClick={() => void refetch()}>
          <RefreshCw className={isFetching ? 'animate-spin' : ''} />
          {t('刷新', 'Refresh')}
        </Button>
      </Heading>
      <Failure error={error} />
      {!data.certificates.length ? (
        <Empty
          icon={<ShieldCheck />}
          title={t('暂无 TLS 监控', 'No TLS monitors')}
          description={t(
            '添加 TLS / SSL 监控后，可在这里跟踪证书期限。',
            'Add a TLS / SSL monitor to track certificate expiry here.',
          )}
        >
          <Link className="link" to="/monitors">
            {t('前往监控', 'View monitors')}
          </Link>
        </Empty>
      ) : (
        <>
          <section
            className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6"
            aria-label={t('按剩余期限筛选', 'Filter by time left')}
          >
            {bands.map((value) => (
              <button
                type="button"
                key={value}
                aria-pressed={band === value}
                className="panel grid gap-2 p-4 text-left hover:bg-muted aria-pressed:border-ring aria-pressed:bg-tint"
                onClick={() => {
                  setBand(band === value ? undefined : value)
                  setPage(0)
                }}
              >
                <span className="row text-[13px] font-medium text-muted-foreground">
                  <span className="size-2 rounded-full" style={{ background: colors[value] }} />
                  {labels[value]}
                </span>
                <strong className="text-2xl font-semibold">
                  {matching.filter((item) => item.band === value).length}
                </strong>
              </button>
            ))}
          </section>
          <p className="subtle">
            {t(
              '按最近一次获取的完整天数估算，每过 24 小时减 1 天。实际到期时间可能相差近一天。分级包含陈旧数据，续期后请核对最新检测。',
              'Estimates subtract one day per 24 hours from the last whole-day reading. Expiry can differ by nearly a day. Counts include stale data. Check for a new reading after renewal.',
            )}
          </p>
          <div className="row min-w-0 flex-wrap">
            <div className="relative w-full sm:w-auto sm:min-w-48 sm:flex-1">
              <Search className="absolute top-2.5 left-3 text-muted-foreground" size={16} />
              <Input
                type="search"
                className="pl-9"
                aria-label={t('搜索监控或分组', 'Search monitors or groups')}
                placeholder={t('搜索监控或分组', 'Search monitors or groups')}
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value)
                  setPage(0)
                }}
              />
            </div>
            <select
              className="control sm:w-auto"
              aria-label={t('检测状态', 'Check status')}
              value={condition}
              onChange={(event) => {
                setCondition(event.target.value)
                setPage(0)
              }}
            >
              <option value="">{t('全部状态', 'All statuses')}</option>
              <option value="failed">{t('最近检测失败', 'Last check failed')}</option>
              <option value="stale">{t('数据陈旧', 'Stale data')}</option>
              <option value="PAUSED">{t('已暂停', 'Paused')}</option>
              <option value="MAINTENANCE">{t('维护中', 'Maintenance')}</option>
            </select>
            <select
              className="control sm:w-auto"
              aria-label={t('剩余期限排序', 'Sort by time left')}
              value={sort}
              onChange={(event) => {
                setSort(event.target.value)
                setPage(0)
              }}
            >
              <option value="asc">{t('最早到期优先', 'Earliest expiry first')}</option>
              <option value="desc">{t('最晚到期优先', 'Latest expiry first')}</option>
            </select>
          </div>
          {(band || condition || search || pages > 1) && (
            <div className="spread text-[13px]">
              <div className="row flex-wrap">
                <span role="status" className="subtle">
                  {pages > 1 &&
                    current * pageSize + 1 + '–' + (current * pageSize + visible.length) + ' / '}
                  {t(
                    '共 ' + list.length + ' 个监控',
                    list.length === 1 ? '1 monitor' : list.length + ' monitors',
                  )}
                </span>
                {(band || condition || search) && (
                  <button type="button" className="link" onClick={clear}>
                    {t('清空筛选', 'Clear filters')}
                  </button>
                )}
              </div>
              {pages > 1 && (
                <div className="row">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!current}
                    onClick={() => setPage(current - 1)}
                  >
                    {t('上一页', 'Previous')}
                  </Button>
                  <span>
                    {current + 1} / {pages}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={current + 1 === pages}
                    onClick={() => setPage(current + 1)}
                  >
                    {t('下一页', 'Next')}
                  </Button>
                </div>
              )}
            </div>
          )}
          {visible.length ? (
            <section
              className="panel divide-y overflow-hidden"
              aria-label={t('TLS 监控', 'TLS monitors')}
            >
              <div className={cn('eyebrow hidden gap-4 bg-sidebar px-5 py-3 md:grid', columns)}>
                <span>{t('监控', 'Monitor')}</span>
                <span>{t('预计剩余期限', 'Estimated time left')}</span>
                <span>{t('最近获取证书信息', 'Last observation')}</span>
                <span>{t('最近检测', 'Last check')}</span>
              </div>
              {visible.map((item) => (
                <CertificateRow key={item.id} item={item} />
              ))}
            </section>
          ) : (
            <Empty title={t('未找到匹配的 TLS 监控', 'No matching TLS monitors')} />
          )}
        </>
      )}
    </>
  )
}
