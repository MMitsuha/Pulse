import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Globe2, Plus, Trash2 } from 'lucide-react'
import type { Monitor, RegionalProbe } from '@pulse/types'
import { CopyValue, Failure, Field, FormActions, IconButton, Modal } from '../../components/common'
import { DeleteItem } from '../../components/confirm'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { State, Strip } from '../../components/monitor-status'
import { canKeepData, invalidate, request, useData, useUser } from '../../lib/api'
import { useI18n } from '../../lib/i18n'

function RegisterProbe({
  path,
  provider,
  close,
}: {
  path: string
  provider: string
  close: () => void
}) {
  const { t } = useI18n()
  const create = useMutation({
    mutationFn: (region: string) => request<{ id: string; token: string }>(path, 'POST', { region }),
    onSuccess: () => {
      void invalidate(path)
    },
  })
  const dismiss = () => {
    if (!create.isPending) close()
  }
  return (
    <Modal title={t('添加探针', 'Add probe')} onClose={dismiss}>
      {create.data ? (
        <>
          <p>
            {t(
              '请立即保存探针令牌，仅显示这一次。',
              'Save this probe token now. It is shown only once.',
            )}
          </p>
          <CopyValue value={create.data.token} />
          <p className="subtle">
            {t(
              '在对应地域运行探针，将令牌填入 PULSE_PROBE_TOKEN。目标由节点本地配置，必须与当前监控一致。',
              'On the regional host set PULSE_PROBE_TOKEN and configure the same target locally.',
            )}
          </p>
          <code className="rounded-lg bg-muted p-3 text-xs">
            {'PULSE_SERVER=' +
              location.origin +
              '\nPULSE_PROBE_PROVIDER=' +
              provider +
              '\nPULSE_PROBE_CONFIG=' +
              t('<目标配置 JSON>', '<target config JSON>') +
              '\nnode dist/probe.mjs'}
          </code>
          <Button onClick={close}>{t('我已保存', 'Done')}</Button>
        </>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (!create.isPending) create.mutate(String(new FormData(e.currentTarget).get('region')))
          }}
        >
          <Field label={t('地域名称', 'Region name')}>
            <Input
              name="region"
              placeholder={t('例如 上海', 'e.g. London')}
              autoFocus
              maxLength={64}
              pattern=".*\S.*"
              required
            />
          </Field>
          <p className="subtle">
            {t(
              '每个节点使用独立令牌。只对已授权目标部署探针，不会下发控制台中的地址或凭据。',
              'Use a separate token per regional host. Only monitor authorized targets. Addresses and credentials stay local.',
            )}
          </p>
          <Failure error={create.error} />
          <FormActions
            onClose={dismiss}
            pending={create.isPending}
            label={t('创建探针', 'Create probe')}
          />
        </form>
      )}
    </Modal>
  )
}
function reporting(status: RegionalProbe['status']) {
  return status === 'UP' || status === 'DOWN' || status === 'DEGRADED'
}

export function ProbePanel({ monitor }: { monitor: Monitor }) {
  const { t, time } = useI18n()
  const admin = useUser().role === 'admin'
  const path = '/monitors/' + monitor.id + '/probes'
  const { data: cached, error } = useData<RegionalProbe[]>(path, true, 15000)
  const data = canKeepData(error) ? cached : undefined
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<RegionalProbe>()
  const other = {
    DISABLED: t('配置已变更，需重新添加', 'Configuration changed. Re-register'),
    SUSPENDED: t('暂停检测', 'Suspended'),
    PENDING: t('等待上报', 'Waiting'),
    STALE: t('上报超时', 'Stale'),
  }
  const current = data?.filter((p) => reporting(p.status)) ?? []
  const failed = current.filter((p) => p.status === 'DOWN').length
  const mixed = failed > 0 && failed < current.length
  if (!admin && !data?.length && !error) return null
  return (
    <section className="panel inset stack">
      <div className="spread">
        <h2 className="title row">
          <Globe2 size={17} />
          {t('多地域探针', 'Regional probes')}
        </h2>
        {admin && (
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            <Plus />
            {t('添加探针', 'Add probe')}
          </Button>
        )}
      </div>
      <Failure error={error} />
      <p className="subtle">
        {current.length > 0 && (
          <strong className={mixed ? 'text-[var(--warn)]' : 'text-foreground'}>
            {mixed
              ? t('地域检测结果不一致', 'Regional results differ')
              : t(
                  '有效地域 ' + current.length + ' 个，失败 ' + failed + ' 个',
                  `${failed} of ${current.length} reporting ${current.length === 1 ? 'region' : 'regions'} failed`,
                )}{' '}
            ·{' '}
          </strong>
        )}
        {t(
          '独立对照各地最近 36 次采样，不计入主监控的告警或可用率。',
          'Compare the last 36 regional checks. Primary alerts and uptime are unaffected.',
        )}
      </p>
      {data?.map((p) => {
        const last = p.samples.at(-1)
        return (
          <div
            key={p.id}
            className="grid min-w-0 items-center gap-3 border-t pt-3 sm:grid-cols-[minmax(0,1fr)_minmax(115px,1fr)_auto]"
          >
            <div className="min-w-0">
              <p className="truncate font-medium" title={p.region}>
                {p.region}
              </p>
              <span className="subtle">{last ? time(last.at) : '—'}</span>
            </div>
            <Strip
              recent={p.samples.map((s) => ({
                at: s.at,
                ok: s.ok,
                status: !s.ok ? 'DOWN' : s.degraded ? 'DEGRADED' : 'UP',
              }))}
            />
            <div className="row flex-wrap">
              {last && <span className="subtle">{last.latencyMs} ms</span>}
              {last?.code && <code className="text-xs">{last.code}</code>}
              {reporting(p.status) ? (
                <State status={p.status} />
              ) : (
                <span className="subtle">{other[p.status]}</span>
              )}
              {admin && (
                <IconButton
                  label={t('移除探针 ', 'Remove probe ') + p.region}
                  onClick={() => setDeleting(p)}
                >
                  <Trash2 />
                </IconButton>
              )}
            </div>
          </div>
        )
      })}
      {admin && adding && (
        <RegisterProbe provider={monitor.provider} path={path} close={() => setAdding(false)} />
      )}
      {admin && deleting && (
        <DeleteItem
          name={deleting.region}
          path={'/probes/' + deleting.id}
          onClose={() => {
            setDeleting(undefined)
            void invalidate(path)
          }}
        />
      )}
    </section>
  )
}
