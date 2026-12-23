import { lazy, Suspense, useMemo, type ReactNode } from 'react'
import type { History, Period, Sample } from '@pulse/types'
import { useI18n } from '../lib/i18n'
import { Loading } from './common'
const Plot = lazy(() => import('./plot'))
export function Range({ range, set }: { range: Period; set: (s: Period) => void }) {
  const { t } = useI18n()
  return (
    <div className="segmented">
      {(['24h', '7d', '30d', '90d'] as const).map((r) => (
        <button key={r} type="button" aria-pressed={range === r} onClick={() => set(r)}>
          {t(r.replace('h', ' 小时').replace('d', ' 天'), r)}
        </button>
      ))}
    </div>
  )
}
export function HistoryPanel({
  history,
  range,
  latency,
  setLatency,
  samples,
  rangeControl,
  children,
}: {
  history: History
  range: Period
  latency: boolean
  setLatency: (b: boolean) => void
  samples?: Sample[]
  rangeControl?: ReactNode
  children?: ReactNode
}) {
  const { t } = useI18n()
  // For fresh monitors an hourly average can flatten a whole outage into one dot.
  // Switch to individual samples only when the full period fits in the result set.
  const individual = useMemo(() => {
    if (
      !latency ||
      range !== '24h' ||
      !samples ||
      history.samples < 2 ||
      history.samples > samples.length
    )
      return
    const relevant = samples.filter((sample) => sample.at >= history.points[0].at)
    if (relevant.length !== history.samples) return
    return relevant.reverse()
  }, [latency, range, samples, history])
  return (
    <section className="panel min-w-0">
      <div className="spread px-4 pt-4 sm:px-5">
        <div className="row flex-wrap gap-x-3">
          <div className="segmented">
            <button aria-pressed={latency} onClick={() => setLatency(true)}>
              {t('响应时间', 'Latency')}
            </button>
            <button aria-pressed={!latency} onClick={() => setLatency(false)}>
              {t('可用率', 'Uptime')}
            </button>
          </div>
          {history.samples > 0 && (
            <span className="subtle">
              {history.samples.toLocaleString()} {t('次检测', 'checks')}
              {!individual &&
                ' · ' + (range === '24h' ? t('按小时', 'Hourly') : t('按 UTC 自然日', 'Daily · UTC'))}
            </span>
          )}
        </div>
        {rangeControl}
      </div>
      <div className="px-4 pt-2 pb-4 sm:px-5">
        {history.samples ? (
          <Suspense fallback={<Loading />}>
            <Plot
              points={history.points}
              samples={individual}
              latency={latency}
              daily={range !== '24h'}
            />
          </Suspense>
        ) : (
          <p className="subtle grid min-h-32 place-items-center">{t('暂无检测数据', 'No checks yet')}</p>
        )}
      </div>
      {children}
    </section>
  )
}
