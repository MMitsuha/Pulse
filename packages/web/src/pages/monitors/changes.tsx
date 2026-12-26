import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { FileText, Pencil } from 'lucide-react'
import type { Monitor, NotificationPolicy } from '@pulse/types'
import { request, invalidate, useData } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { downloadFile } from '../../lib/download'
import { parseTags } from '../../lib/utils'
import { CheckBox, CopyValue, Field, Modal, Failure } from '../../components/common'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { DependencyFields } from './dependencies'
import { CheckNumber, SeverityOptions } from './settings'

type Draft =
  { ids: string[]; patch: Record<string, unknown> } | { yaml: string; revision?: FormDataEntryValue }
type Change = {
  name: string
  action: 'create' | 'update' | 'unchanged'
  fields: Record<string, unknown>
}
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
  const ids = monitors?.map((m) => m.id)
  const download = useMutation({
    mutationFn: async () => {
      const result = await request<{ yaml: string }>('/monitors/export')
      downloadFile(new Blob([result.yaml], { type: 'application/yaml' }), 'pulse-monitors.yaml')
    },
  })
  const change = useMutation({
    mutationFn: async ({ draft, fingerprint }: { draft: Draft; fingerprint?: string }) => {
      const applied = fingerprint !== undefined
      const result = await request<Plan>(
        applied ? '/monitors/apply' : '/monitors/plan',
        'POST',
        applied ? { ...draft, fingerprint, authorized: true } : draft,
      )
      if (applied) await invalidate('/monitors', '/overview', '/incidents', '/audit')
      return { ...result, draft, applied }
    },
  })
  const plan = change.data
  const complete = plan?.applied
  const dismiss = () => {
    if (!change.isPending) {
      close()
      if (complete) done?.()
    }
  }
  const numeric = [
    ['intervalSec', t('检测间隔 (s)', 'Interval (s)')],
    ['timeoutMs', t('超时 (ms)', 'Timeout (ms)')],
    ['retries', t('重试次数', 'Retries')],
    ['failureThreshold', t('故障阈值', 'Failure threshold')],
    ['responseThresholdMs', t('降级阈值 (ms)', 'Latency threshold (ms)')],
  ] as const
  const actions = {
    create: t('新建', 'Create'),
    update: t('更新', 'Update'),
    unchanged: t('无变更', 'Unchanged'),
  }
  const labels: Record<string, string> = {
    ...Object.fromEntries(numeric),
    name: t('名称', 'Name'),
    provider: t('监控类型', 'Monitor type'),
    group: t('分组', 'Group'),
    tags: t('标签', 'Tags'),
    severity: t('等级', 'Severity'),
    policyId: t('策略', 'Policy'),
    dependsOn: t('上游', 'Dependencies'),
    config: t('目标设置', 'Target settings'),
    windows: t('维护窗口', 'Maintenance windows'),
    flap: t('抖动检测', 'Flapping detection'),
    allowPrivate: t('允许内网地址', 'Allow private addresses'),
    allowReserved: t('允许保留地址', 'Allow reserved addresses'),
  }
  const reset = change.reset
  const rate = monitors?.reduce((a, m) => a + 60 / m.intervalSec, 0)
  const interval = plan && 'patch' in plan.draft ? plan.draft.patch.intervalSec : undefined
  return (
    <Modal title={title} wide onClose={dismiss}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (change.isPending || complete) return
          const f = new FormData(e.currentTarget)
          if (!ids) {
            change.mutate({ draft: { yaml, revision: f.get('revision') || undefined } })
            return
          }
          const patch: Record<string, unknown> = {}
          for (const [k] of numeric) if (f.get(k)) patch[k] = Number(f.get(k))
          for (const k of ['addTags', 'removeTags']) if (f.get(k)) patch[k] = parseTags(f.get(k))
          if (group) patch.group = f.get('group')
          if (replace) patch.dependsOn = parents
          if (f.get('severity')) patch.severity = f.get('severity')
          if (f.get('policyId')) patch.policyId = f.get('policyId') === 'none' ? null : f.get('policyId')
          change.mutate({ draft: { ids, patch } })
        }}
      >
        <fieldset disabled={change.isPending || complete} className="stack" onChange={reset}>
          {ids ? (
            <>
              <p className="subtle">
                {t(
                  '已选 ' + ids.length + ' 项。留空的设置保持不变。',
                  ids.length + ' selected. Blank fields keep existing settings.',
                )}
              </p>
              <div className="grid-fields">
                {numeric.map(([key, label]) => (
                  <CheckNumber key={key} name={key} label={label} />
                ))}
                <Field label={t('等级', 'Severity')}>
                  <select name="severity" className="control">
                    <option value="">{t('保持不变', 'No change')}</option>
                    <SeverityOptions />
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
                  ids={ids}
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
                <Button
                  type="button"
                  variant="outline"
                  disabled={download.isPending}
                  onClick={() => download.mutate()}
                >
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
                className="max-w-full"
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
            <h3 className="font-medium" aria-live="polite">
              {complete ? t('已应用', 'Applied') : t('预览变更', 'Review changes')} · {plan.affected} /{' '}
              {plan.changes.length}
            </h3>
            {rate !== undefined && monitors && (
              <p className="subtle">
                {t('预计每分钟检测次数', 'Estimated checks per minute')} {rate.toFixed(1)} →{' '}
                {(typeof interval === 'number' ? (60 * monitors.length) / interval : rate).toFixed(1)}
              </p>
            )}
            <div className="max-h-64 divide-y overflow-auto">
              {plan.changes.map((c, i) => (
                <div key={i} className="py-2 text-xs break-all">
                  <b>{c.name}</b> · {actions[c.action]}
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
          <Button type="button" variant="outline" disabled={change.isPending} onClick={dismiss}>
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
              onClick={() => change.mutate({ draft: plan.draft, fingerprint: plan.fingerprint })}
            >
              {t('确认授权并应用', 'Authorize and apply')}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  )
}
