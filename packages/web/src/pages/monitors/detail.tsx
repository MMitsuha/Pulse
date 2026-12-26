import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useParams, useNavigate } from '@tanstack/react-router'
import { Activity, TriangleAlert, Clock3, Timer, KeySquare } from 'lucide-react'
import type { Monitor, History, Sample, Period } from '@pulse/types'
import { canKeepData, request, useData, useUser } from '../../lib/api'
import { severityLabels, useI18n } from '../../lib/i18n'
import { number } from '../../lib/utils'
import { Failure, Loading, PageTabs, Modal, FormActions } from '../../components/common'
import { Button } from '../../components/ui/button'
import { hasAddressAccess } from '../../components/reserved-addresses'
import { Timeline } from './timeline'
import { messages, State } from '../../components/monitor-status'
import { Metrics } from '../../components/metrics'
import { Percentiles } from '../../components/percentiles'
import { HistoryPanel, Range } from '../../components/history'
import { MonitorActions, BulkActions } from './actions'
import { IncidentList } from '../incidents'
import { Deliveries } from '../notifications/deliveries'
import { MonitorEditor, PushKey } from './editor'
import { MaintenanceSummary } from './maintenance'
import { CheckHistory } from './check-history'
import { SaveTemplate, useCopyMonitor } from './presets'
import { Flapping } from './flapping'
import { ProbePanel } from './probes'

function Configuration({ m }: { m: Monitor }) {
  const { t, time, lang } = useI18n()
  const canEdit = useUser().role !== 'viewer'
  const navigate = useNavigate()
  const [confirm, setConfirm] = useState(false)
  const key = useMutation({
    mutationFn: () => request<{ pushKey: string }>('/monitors/' + m.id + '/push-key', 'POST', {}),
    onSuccess: () => setConfirm(false),
  })
  function dismiss() {
    if (key.isPending) return
    key.reset()
    setConfirm(false)
  }
  const values = [
    [t('告警等级', 'Alert severity'), severityLabels[m.severity][lang]],
    [t('监控类型', 'Provider'), m.provider.toUpperCase()],
    ...(m.provider !== 'heartbeat'
      ? [
          [
            t('允许所有保留地址', 'Allow all reserved addresses'),
            hasAddressAccess(m) ? t('开启', 'On') : t('关闭', 'Off'),
          ],
        ]
      : []),
    [t('检查间隔', 'Check interval'), m.intervalSec + 's'],
    [t('请求超时', 'Timeout'), m.timeoutMs + ' ms'],
    [t('重试次数', 'Retries'), m.retries],
    [t('判定故障所需连续失败次数', 'Consecutive failures'), m.failureThreshold],
    [t('性能阈值', 'Latency threshold'), m.responseThresholdMs ? m.responseThresholdMs + ' ms' : '—'],
    [t('分组', 'Group'), m.group || '—'],
    [t('标签', 'Tags'), m.tags.join(', ') || '—'],
    [t('创建时间', 'Created'), time(m.createdAt)],
    ...(m.provider === 'heartbeat' ? [[t('最近心跳', 'Last heartbeat'), time(m.heartbeatAt)]] : []),
  ]
  return (
    <section className="stack">
      <dl className="grid gap-x-5 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
        {values.map(([label, value]) => (
          <div key={label}>
            <dt className="subtle">{label}</dt>
            <dd className="mt-1 break-words font-medium">{value}</dd>
          </div>
        ))}
        {m.windows.map((w, i) => (
          <div key={i} className="sm:col-span-2">
            <dt className="subtle [overflow-wrap:anywhere]">{w.title}</dt>
            <dd>
              {time(w.startsAt)} – {time(w.endsAt)}
            </dd>
          </div>
        ))}
      </dl>
      {canEdit && (
        <div className="spread">
          <div className="row flex-wrap">
            <SaveTemplate monitor={m} />
            {m.provider === 'heartbeat' && (
              <Button variant="outline" size="sm" onClick={() => setConfirm(true)}>
                <KeySquare />
                {t('轮换上报密钥', 'Rotate heartbeat key')}
              </Button>
            )}
          </div>
          <BulkActions monitors={[m]} onDelete={() => void navigate({ to: '/monitors' })} />
        </div>
      )}
      {canEdit && confirm && (
        <Modal title={t('轮换上报密钥', 'Rotate heartbeat key')} onClose={dismiss}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              if (!key.isPending) key.mutate()
            }}
          >
            <p>
              {t('当前上报地址将立即失效。', 'The current heartbeat URL will stop working immediately.')}
            </p>
            <Failure error={key.error} />
            <FormActions onClose={dismiss} pending={key.isPending} label={t('轮换', 'Rotate')} />
          </form>
        </Modal>
      )}
      {canEdit && key.data && <PushKey secret={key.data.pushKey} onClose={dismiss} />}
    </section>
  )
}
export function MonitorDetail() {
  const { id } = useParams({ strict: false })
  const { t, time, lang } = useI18n()
  const canEdit = useUser().role !== 'viewer'
  const duplicate = useCopyMonitor()
  const [editing, setEditing] = useState<Monitor>()
  const [tab, setTab] = useState('results'),
    [range, setRange] = useState<Period>('24h'),
    [latency, setLatency] = useState(true)
  const { data: m, error } = useData<Monitor>('/monitors/' + id, true, 30000)
  const checks = useData<Sample[]>('/monitors/' + id + '/results', true, 30000)
  const historyQuery = useData<History>('/history/' + id + '?range=' + range, true, 30000)
  const history = canKeepData(historyQuery.error) ? historyQuery.data : undefined
  const samples = canKeepData(checks.error) ? checks.data : undefined
  const rangeControl = <Range range={range} set={setRange} />
  if (!m || !canKeepData(error)) return error ? <Failure error={error} /> : <Loading />
  return (
    <>
      <header className="spread">
        <div className="min-w-0">
          <div className="row flex-wrap gap-3">
            <h1 className="max-w-full text-[26px] font-semibold tracking-tight break-words">{m.name}</h1>
            <Flapping monitor={m} />
            <State status={m.status} failures={m.failures} threshold={m.failureThreshold} />
          </div>
          <p className="subtle mt-1 [overflow-wrap:anywhere]">
            {m.provider.toUpperCase()}
            {m.group && ' · ' + m.group}
            {m.checkedAt && ' · ' + time(m.checkedAt)}
            {m.message && (
              <>
                {' '}
                · <span>{messages(m.message, lang)}</span>
              </>
            )}
            {((!m.allowPrivate && m.message === 'Local destination not allowed') ||
              (!m.allowReserved && m.message === 'Reserved address blocked')) && (
              <span className="mt-1 block">
                {t(
                  '管理员可在「编辑监控」中开启「允许所有保留地址」。',
                  'An admin can enable “Allow all reserved addresses” in Edit monitor.',
                )}
              </span>
            )}
          </p>
          <MaintenanceSummary monitor={m} />
        </div>
        <MonitorActions key={m.id} monitor={m} onEdit={setEditing} onCopy={duplicate.copy} expanded />
      </header>

      {canEdit && duplicate.editor}
      {canEdit && editing?.id === m.id && (
        <MonitorEditor monitor={editing} onClose={() => setEditing(undefined)} />
      )}
      <Failure error={error ?? historyQuery.error} />
      {history ? (
        <>
          <Metrics
            items={[
              [
                t('可用率', 'Uptime'),
                number(history.uptime, '%', 2),
                Activity,
                m.status === 'DOWN' ? 'var(--danger)' : m.status === 'UP' ? 'var(--success)' : undefined,
              ],
              [t('最近响应', 'Last response'), number(m.latencyMs, ' ms'), Timer],
              [t('平均响应', 'Average response'), number(history.latencyMs, ' ms'), Clock3],
              [
                t('连续失败', 'Failures in a row'),
                m.failures,
                TriangleAlert,
                m.failures ? 'var(--danger)' : undefined,
              ],
            ]}
          />
          <Percentiles monitorId={m.id} range={range} />
          <HistoryPanel
            history={history}
            range={range}
            latency={latency}
            setLatency={setLatency}
            samples={samples}
            rangeControl={rangeControl}
          >
            <Timeline samples={samples ?? []} />
          </HistoryPanel>
        </>
      ) : (
        <div className="spread">
          {rangeControl}
          {historyQuery.error ? (
            <Button
              variant="outline"
              disabled={historyQuery.isFetching}
              onClick={() => void historyQuery.refetch()}
            >
              {t('重试', 'Try again')}
            </Button>
          ) : (
            <Loading />
          )}
        </div>
      )}
      {['http', 'tcp', 'dns', 'tls', 'websocket', 'ping'].includes(m.provider) && (
        <ProbePanel key={m.id} monitor={m} />
      )}
      <section className="panel detail-log min-w-0">
        <PageTabs
          value={tab}
          onChange={setTab}
          items={[
            ['results', t('检测记录', 'Checks')],
            ['incidents', t('故障历史', 'Incidents')],
            ['deliveries', t('通知记录', 'Notifications'), t('通知', 'Delivery log')],
            ['config', t('配置', 'Configuration'), t('配置', 'Config')],
          ]}
        />
        {tab === 'results' ? (
          <CheckHistory key={m.id} monitorId={m.id} />
        ) : tab === 'incidents' ? (
          <div className="inset">
            <IncidentList monitorId={m.id} />
          </div>
        ) : tab === 'deliveries' ? (
          <div className="inset">
            <Deliveries monitorId={m.id} />
          </div>
        ) : (
          <div className="inset">
            <Configuration key={m.id} m={m} />
          </div>
        )}
      </section>
    </>
  )
}
