import type { Sample } from '@pulse/types'
import { CircleCheck, CircleX, TriangleAlert } from 'lucide-react'
import { useI18n } from '../../lib/i18n'
import { messages } from '../../components/monitor-status'
import { Empty, Loading } from '../../components/common'

export function CheckResult({ sample }: { sample: Sample }) {
  const { t } = useI18n()
  const degraded = sample.ok && sample.status === 'DEGRADED'
  const Icon = !sample.ok ? CircleX : degraded ? TriangleAlert : CircleCheck
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium"
      style={{ color: !sample.ok ? 'var(--danger)' : degraded ? 'var(--warn)' : 'var(--success)' }}
    >
      <Icon size={14} />
      {!sample.ok ? t('失败', 'Failed') : degraded ? t('性能下降', 'Degraded') : t('成功', 'Passed')}
    </span>
  )
}

export function checkDuration(ms: number) {
  return ms === 0 ? '<1 ms' : ms + ' ms'
}

export function Checks({ data }: { data?: Sample[] }) {
  const { t, time, lang } = useI18n()
  if (!data) return <Loading />
  if (!data.length) return <Empty title={t('暂无检测记录', 'No checks yet')} />
  return (
    <table className="checks-table">
      <thead>
        <tr>
          <th>{t('检测时间', 'Checked')}</th>
          <th>{t('检测结果', 'Result')}</th>
          <th>{t('详情', 'Details')}</th>
          <th>{t('耗时', 'Duration')}</th>
          <th>{t('尝试次数', 'Attempts')}</th>
        </tr>
      </thead>
      <tbody>
        {data.map((sample) => (
          <tr key={sample.id}>
            <td>
              <time dateTime={new Date(sample.at).toISOString()}>{time(sample.at)}</time>
            </td>
            <td>
              <CheckResult sample={sample} />
            </td>
            <td>
              {sample.code != null && <span className="mr-2 font-mono text-xs">{sample.code}</span>}
              <span>{messages(sample.message, lang)}</span>
              {sample.trace?.length && (
                <details className="mt-1">
                  <summary className="link">
                    {t('请求瀑布图', 'Request waterfall')} ({sample.trace.length})
                  </summary>
                  {sample.trace.map((p, i) => {
                    const phases = [
                      ['DNS', p.dnsMs],
                      ['TCP', p.tcpMs],
                      ['TLS', p.tlsMs],
                      ['TTFB', p.ttfbMs],
                      [t('下载', 'Download'), p.downloadMs],
                    ] as const
                    const sum = phases.reduce((s, x) => s + x[1], 0)
                    const total = Math.max(p.totalMs, sum, 0.01)
                    const meta = [p.address, p.protocol, p.code].filter((x) => x != null).join(' ')
                    return (
                      <div className="mt-2 grid gap-1 text-xs" key={i}>
                        <p>
                          {[
                            '#' + p.step + '.' + p.hop,
                            meta,
                            p.bytes + ' B',
                            p.totalMs + ' ms',
                            p.failed ? t('失败', 'Failed') : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        {phases.map(([label, ms], n, items) => (
                          <div key={label} className="grid grid-cols-[3rem_1fr_auto] items-center gap-1">
                            <span>{label}</span>
                            <div className="overflow-hidden rounded bg-muted">
                              <div
                                className="h-2 rounded bg-primary"
                                style={{
                                  marginLeft:
                                    (100 * items.slice(0, n).reduce((s, x) => s + x[1], 0)) / total +
                                    '%',
                                  width: Math.min(100, (ms * 100) / total) + '%',
                                  minWidth: ms > 0 ? '2px' : undefined,
                                }}
                              />
                            </div>
                            <span>{ms} ms</span>
                          </div>
                        ))}
                      </div>
                    )
                  })}
                </details>
              )}
              {sample.certificateDays != null ? ' · ' + sample.certificateDays + t(' 天', ' days') : ''}
            </td>
            <td>{checkDuration(sample.latencyMs)}</td>
            <td>
              <span className="md:hidden">{t('尝试 ', 'Attempts ')}</span>
              {sample.attempts}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
