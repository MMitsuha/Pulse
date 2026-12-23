import { RefreshCw, Timer } from 'lucide-react'
import type { Period, ResponsePercentiles } from '@pulse/types'
import { canKeepData, useData } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { number } from '../lib/utils'
import { Failure } from './common'
import { Button } from './ui/button'

export function Percentiles({ monitorId, range }: { monitorId?: string; range: Period }) {
  const { t, time } = useI18n()
  const path = '/percentiles?range=' + range + (monitorId ? '&monitorId=' + monitorId : '')
  // The global scan is explicitly requested. Live overview updates must never
  // trigger a new scan of every service's raw checks.
  const query = useData<ResponsePercentiles>(
    path,
    !!monitorId,
    monitorId && range === '24h' ? 60_000 : undefined,
  )
  const data = canKeepData(query.error) ? query.data : undefined
  const label = t('响应时间分位数', 'Response time percentiles')
  const retained = data?.samples.toLocaleString()
  const total = data?.totalSamples.toLocaleString()
  const partial = data && data.samples < data.totalSamples
  return (
    <section aria-label={label} className="panel min-w-0 px-4 py-3 sm:px-5">
      <div className="spread">
        <div className="row flex-wrap gap-x-5">
          <h2 className="row text-[13px] font-medium">
            <Timer size={16} className="text-muted-foreground" />
            {label}
          </h2>
          {data && (
            <dl className="row flex-wrap gap-x-5">
              {(['p95Ms', 'p99Ms'] as const).map((key) => (
                <div key={key} className="row">
                  <dt className="eyebrow">{key === 'p95Ms' ? 'P95' : 'P99'}</dt>
                  <dd className="font-semibold">{number(data[key], ' ms')}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <div className="row flex-wrap">
          {data && (
            <span className="subtle">
              {partial ? (
                <span className="text-[var(--warn)]">
                  {t(
                    `保留期内仅有 ${retained} / ${total} 次原始检测`,
                    `Only ${retained} of ${total} raw checks retained`,
                  )}
                  {data.firstAt !== null && ` · ${time(data.firstAt)} – ${time(data.lastAt)}`}
                </span>
              ) : data.samples ? (
                t(
                  `${retained} 次原始检测`,
                  data.samples === 1 ? '1 raw check' : `${retained} raw checks`,
                )
              ) : (
                t('暂无检测数据', 'No checks yet')
              )}
              {' · ' + t('更新于 ', 'Updated ') + time(data.asOf)}
            </span>
          )}
          <Button
            type="button"
            size={data ? 'icon-sm' : 'sm'}
            variant={data ? 'ghost' : 'outline'}
            aria-label={data ? t('刷新分位数', 'Refresh percentiles') : undefined}
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
          >
            {(data || query.isFetching) && (
              <RefreshCw className={query.isFetching ? 'animate-spin' : ''} />
            )}
            {!data &&
              (query.isFetching ? t('计算中', 'Calculating') : t('查看 P95 / P99', 'Show P95 / P99'))}
          </Button>
        </div>
      </div>
      {query.error && <Failure error={query.error} />}
    </section>
  )
}
