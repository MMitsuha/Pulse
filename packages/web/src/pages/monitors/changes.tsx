import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { FileText, Pencil } from 'lucide-react'
import type { Monitor, NotificationPolicy } from '@pulse/types'
import { request, invalidate, useData } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { downloadFile } from '../../lib/download'
import { CheckBox, CopyValue, Field, Modal, Failure } from '../../components/common'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { DependencyFields } from './dependencies'

type Change = { name: string; action: string; fields: Record<string, unknown> }
type Plan = {
  fingerprint: string
  changes: Change[]
  affected: number
  created?: { id: string; pushKey: string }[]
}
const sample = `apiVersion: pulse/v1
kind: Monitor
metadata:
  name: Service health
  key: service-health
  group: production
spec:
  type: http
  target: https://example.test/health
  interval: 60
  failureThreshold: 2
  labels: [production]
`
export function ChangeButton({ monitors, done }: { monitors?: Monitor[]; done?: () => void }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const title = monitors ? t('批量编辑', 'Bulk edit') : t('导入与导出 YAML', 'Import / export YAML')
  return (
    <>
      <Button
        type="button"
        size={monitors ? 'sm' : 'default'}
        variant="outline"
        onClick={() => setOpen(true)}
      >
        {monitors ? <Pencil /> : <FileText />}
        {title}
      </Button>
      {open && (
        <ChangeDialog title={title} monitors={monitors} close={() => setOpen(false)} done={done} />
      )}
    </>
  )
}
function ChangeDialog({
  title,
  monitors,
  close,
  done,
}: {
  title: string
  monitors?: Monitor[]
  close: () => void
  done?: () => void
}) {
  const { t } = useI18n()
  const policies = useData<NotificationPolicy[]>('/policies', !!monitors)
  const [group, setGroup] = useState(false)
  const [parents, setParents] = useState<string[]>([])
  const [replace, setReplace] = useState(false)
  const [yaml, setYaml] = useState('')
  const [payload, setPayload] = useState<object>()
  const [complete, setComplete] = useState(false)
  const download = useMutation({
    mutationFn: async () => {
      const result = await request<{ yaml: string }>('/monitors/export')
      downloadFile(new Blob([result.yaml], { type: 'application/yaml' }), 'pulse-monitors.yaml')
    },
  })
  const change = useMutation({
    mutationFn: ({ data, apply }: { data: object; apply: boolean }) =>
      request<Plan>('/monitors/' + (apply ? 'apply' : 'plan'), 'POST', data),
    onSuccess: async (_, v) => {
      if (v.apply) {
        setComplete(true)
        await invalidate('/monitors', '/overview', '/incidents', '/audit')
      }
    },
  })
  const plan = change.data
  const dismiss = () => {
    if (!change.isPending) {
      close()
      if (complete) done?.()
    }
  }
  const numeric = [
    ['intervalSec', t('检测间隔 (s)', 'Interval (s)'), 5, 86400],
    ['timeoutMs', t('超时 (ms)', 'Timeout (ms)'), 100, 60000],
    ['retries', t('重试次数', 'Retries'), 0, 5],
    ['failureThreshold', t('故障阈值', 'Failure threshold'), 1, 100],
    ['responseThresholdMs', t('降级阈值 (ms)', 'Latency threshold (ms)'), 0, 300000],
  ] as const
  const labels: Record<string, string> = {
    ...Object.fromEntries(numeric.map(([key, label]) => [key, label])),
    group: t('分组', 'Group'),
    tags: t('标签', 'Tags'),
    severity: t('等级', 'Severity'),
    policyId: t('策略', 'Policy'),
    dependsOn: t('上游', 'Dependencies'),
    config: t('目标设置', 'Target settings'),
  }
  const reset = () => {
    change.reset()
    setPayload(undefined)
  }
  const rate = monitors?.reduce((a, m) => a + 60 / m.intervalSec, 0)
  return (
    <Modal title={title} wide onClose={dismiss}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (change.isPending || complete) return
          const f = new FormData(e.currentTarget)
          const patch: Record<string, unknown> = {}
          for (const [k] of numeric) if (f.get(k)) patch[k] = Number(f.get(k))
          for (const k of ['addTags', 'removeTags'])
            if (f.get(k))
              patch[k] = String(f.get(k))
                .split(/[,，]/)
                .map((s) => s.trim())
                .filter(Boolean)
          if (group) patch.group = f.get('group')
          if (replace) patch.dependsOn = parents
          if (f.get('severity')) patch.severity = f.get('severity')
          if (f.get('policyId')) patch.policyId = f.get('policyId') === 'none' ? null : f.get('policyId')
          const data = monitors
            ? { ids: monitors.map((m) => m.id), patch }
            : { yaml, revision: f.get('revision') || undefined }
          setPayload(data)
          change.mutate({ data, apply: false })
        }}
      >
        <fieldset disabled={change.isPending || complete} className="stack" onChange={reset}>
          {monitors ? (
            <>
              <p className="subtle">
                {t(
                  '已选 ' + monitors.length + ' 项。留空的设置保持不变。',
                  monitors.length + ' selected. Blank fields keep existing settings.',
                )}
              </p>
              <div className="grid-fields">
                {numeric.map(([key, label, min, max]) => (
                  <Field label={label} key={key}>
                    <Input
                      name={key}
                      type="number"
                      min={min}
                      max={max}
                      placeholder={t('保持不变', 'No change')}
                    />
                  </Field>
                ))}
                <Field label={t('等级', 'Severity')}>
                  <select name="severity" className="control">
                    <option value="">{t('保持不变', 'No change')}</option>
                    {['Critical', 'Warning', 'Info'].map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                </Field>
                <Field label={t('添加标签', 'Add tags')}>
                  <Input name="addTags" placeholder="prod, api" />
                </Field>
                <Field label={t('移除标签', 'Remove tags')}>
                  <Input name="removeTags" />
                </Field>
                <Field label={t('通知策略', 'Policy')}>
                  <select name="policyId" className="control">
                    <option value="">{t('保持不变', 'No change')}</option>
                    <option value="none">{t('匹配全局规则', 'Global rules')}</option>
                    {policies.data?.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <div className="stack gap-1">
                  <CheckBox checked={group} onChange={setGroup}>
                    {t('修改分组', 'Change group')}
                  </CheckBox>
                  {group && (
                    <Input
                      aria-label={t('新分组', 'New group')}
                      name="group"
                      maxLength={80}
                      placeholder={t('留空清除分组', 'Blank clears group')}
                    />
                  )}
                </div>
              </div>
              <CheckBox checked={replace} onChange={setReplace}>
                {t('替换上游依赖（空列表会清除）', 'Replace upstreams (empty clears)')}
              </CheckBox>
              {replace && (
                <DependencyFields
                  value={parents}
                  onChange={(x) => {
                    reset()
                    setParents(x)
                  }}
                />
              )}
            </>
          ) : (
            <>
              <div className="spread">
                <Button type="button" variant="outline" onClick={() => download.mutate()}>
                  {t('导出脱敏配置', 'Export redacted YAML')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    reset()
                    setYaml(sample)
                  }}
                >
                  {t('载入示例', 'Load example')}
                </Button>
              </div>
              <p className="subtle">
                {t(
                  '按 key 同步，未列出的服务会保留。导出不含目标和凭据。',
                  'Sync by key. Omitted monitors are kept. Export excludes targets and credentials.',
                )}
              </p>
              <input
                type="file"
                accept=".yml,.yaml,.json"
                aria-label={t('导入配置文件', 'Import file')}
                onChange={async (e) => {
                  const f = e.target.files?.[0]
                  if (f) {
                    setYaml(await f.text())
                    reset()
                  }
                }}
              />
              <Field label="YAML">
                <textarea
                  required
                  className="control h-52 font-mono text-xs"
                  value={yaml}
                  onChange={(e) => setYaml(e.target.value)}
                  placeholder={sample}
                />
              </Field>
              <Field label={t('Git 提交号（可选）', 'Git revision (optional)')}>
                <Input name="revision" pattern="[a-fA-F0-9]{7,64}" />
              </Field>
            </>
          )}
        </fieldset>
        <Failure error={change.error ?? download.error} />
        {plan && (
          <section className="stack rounded-lg border p-3">
            <h3 className="font-medium">
              {complete ? t('已应用', 'Applied') : t('预览变更', 'Review changes')} · {plan.affected} /{' '}
              {plan.changes.length}
            </h3>
            {rate !== undefined && monitors && (
              <p className="subtle">
                {t('预计每分钟检测次数', 'Estimated checks per minute')} {rate.toFixed(1)} →{' '}
                {monitors
                  .reduce(
                    (a, m) =>
                      a +
                      60 /
                        ((payload as { patch?: { intervalSec?: number } } | undefined)?.patch
                          ?.intervalSec ?? m.intervalSec),
                    0,
                  )
                  .toFixed(1)}
              </p>
            )}
            <div className="max-h-64 divide-y overflow-auto">
              {plan.changes.map((c, i) => (
                <div key={i} className="py-2 text-xs break-all">
                  <b>{c.name}</b> · {c.action}
                  {Object.entries(c.fields).map(([key, v]) => (
                    <p key={key}>
                      {labels[key] ?? key} ·{' '}
                      {Array.isArray(v)
                        ? v.map((x) => (x === null ? '—' : JSON.stringify(x))).join(' → ')
                        : t('已变更', 'Changed')}
                    </p>
                  ))}
                </div>
              ))}
            </div>
            {plan.created?.map((m) => (
              <div key={m.id}>
                {t('仅显示一次的心跳地址', 'One-time heartbeat URL')} · {m.id}
                <CopyValue value={location.origin + '/api/push/' + m.pushKey} />
              </div>
            ))}
          </section>
        )}
        <div className="row flex-wrap justify-end">
          <Button type="button" variant="outline" onClick={dismiss}>
            {complete ? t('完成', 'Done') : t('取消', 'Cancel')}
          </Button>
          {!complete && (
            <Button disabled={change.isPending} type="submit">
              {t('预览变更', 'Preview changes')}
            </Button>
          )}
          {plan && !complete && (
            <Button
              type="button"
              disabled={change.isPending}
              onClick={() =>
                change.mutate({
                  data: { ...payload, fingerprint: plan.fingerprint, authorized: true },
                  apply: true,
                })
              }
            >
              {t('确认授权并应用', 'Authorize and apply')}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  )
}
