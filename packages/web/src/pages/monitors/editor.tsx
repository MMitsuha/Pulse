import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { CalendarClock, Plus, Trash2 } from 'lucide-react'
import { maintenanceLimit, maxCheckTimeoutMs } from '@pulse/types'
import type {
  Monitor,
  MonitorSaved,
  MonitorPreset,
  NotificationPolicy,
  Config,
  ProviderInfo,
  Maintenance,
} from '@pulse/types'
import { useI18n } from '../../lib/i18n'
import { ApiError, request, invalidate, useProviders, useData, useUser } from '../../lib/api'
import { ReservedAddresses, hasAddressAccess } from '../../components/reserved-addresses'
import { localDate } from '../../lib/utils'
import {
  Field,
  Modal,
  FormActions,
  Failure,
  Loading,
  CopyValue,
  IconButton,
} from '../../components/common'
import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { SchemaForm, fieldDefaults, fieldValues } from '../../components/schema-form'
import { FlapFields } from './flapping'
import { DependencyFields } from './dependencies'

export function PushKey({ secret, onClose }: { secret: string; onClose: () => void }) {
  const { t } = useI18n()
  return (
    <Modal title={t('心跳上报地址', 'Heartbeat URL')} onClose={onClose}>
      <p className="subtle">
        {t(
          '请立即保存地址。仅显示这一次，任何持有该地址的人都能上报心跳。',
          'Save this URL now. It is shown once and anyone who has it can send a heartbeat.',
        )}
      </p>
      <CopyValue value={location.origin + '/api/push/' + secret} />
      <p className="subtle">
        {t(
          '在任务成功后，向此地址发送 POST 请求。',
          'Send a POST request here each time your job succeeds.',
        )}
      </p>
      <Button onClick={onClose}>{t('我已保存', 'Done')}</Button>
    </Modal>
  )
}

function MaintenanceFields({
  windows,
  set,
}: {
  windows: Maintenance[]
  set: (items: Maintenance[]) => void
}) {
  const { t } = useI18n()
  const now = Date.now()
  const remaining = windows.filter((w) => !(w.startsAt > 0 && w.endsAt > w.startsAt && w.endsAt <= now))
  const expired = windows.length - remaining.length
  function update(i: number, change: Partial<Maintenance>) {
    set(windows.map((w, index) => (index === i ? { ...w, ...change } : w)))
  }
  return (
    <div className="stack">
      <div className="spread">
        <h3 className="row font-medium">
          <CalendarClock size={16} />
          {t('维护窗口', 'Maintenance windows')}
        </h3>
        <div className="row flex-wrap">
          {expired > 0 && (
            <Button size="sm" variant="ghost" type="button" onClick={() => set(remaining)}>
              {t('清理已结束时段', 'Clear expired')} ({expired})
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            type="button"
            disabled={windows.length >= maintenanceLimit}
            onClick={() =>
              set([
                ...windows,
                {
                  title: t('计划维护', 'Scheduled maintenance'),
                  startsAt: Date.now() + 3600000,
                  endsAt: Date.now() + 7200000,
                },
              ])
            }
          >
            <Plus />
            {t('添加时段', 'Add window')}
          </Button>
        </div>
      </div>
      {windows.length >= maintenanceLimit && (
        <p className="subtle" role="status">
          {t(
            '已达到 ' + maintenanceLimit + ' 个时段上限，移除时段后可继续添加。',
            'Limit of ' + maintenanceLimit + ' windows reached. Remove a window to add another.',
          )}
        </p>
      )}
      {windows.map((w, i) => (
        <div className="stack rounded-lg border p-3" key={i}>
          <div className="row">
            <Input
              aria-label={t('维护名称', 'Maintenance title')}
              required
              value={w.title}
              onChange={(e) => update(i, { title: e.target.value })}
            />
            <IconButton
              label={t('删除时段', 'Remove window')}
              onClick={() => set(windows.filter((_, j) => j !== i))}
            >
              <Trash2 />
            </IconButton>
          </div>
          <div className="grid-fields">
            <Field label={t('开始（本地时间）', 'Start (local)')}>
              <Input
                type="datetime-local"
                required
                value={w.startsAt ? localDate(w.startsAt) : ''}
                onChange={(e) =>
                  update(i, { startsAt: e.target.value ? Date.parse(e.target.value) : 0 })
                }
              />
            </Field>
            <Field label={t('结束（本地时间）', 'End (local)')}>
              <Input
                type="datetime-local"
                required
                value={w.endsAt ? localDate(w.endsAt) : ''}
                onChange={(e) => update(i, { endsAt: e.target.value ? Date.parse(e.target.value) : 0 })}
              />
            </Field>
          </div>
        </div>
      ))}
    </div>
  )
}
interface EditorProps {
  monitor?: Monitor
  preset?: MonitorPreset
  onClose: () => void
}
export function MonitorEditor({ monitor, preset, onClose }: EditorProps) {
  const { t } = useI18n()
  const { data, error } = useProviders()
  const source = monitor ?? preset
  if (data?.monitors.some((p) => !source || p.id === source.provider)) {
    return <Editor providers={data.monitors} monitor={monitor} preset={preset} onClose={onClose} />
  }
  return (
    <Modal
      wide
      title={monitor ? t('编辑监控', 'Edit monitor') : t('添加监控', 'Add monitor')}
      onClose={onClose}
    >
      {error ? (
        <Failure error={error} />
      ) : !data ? (
        <Loading />
      ) : (
        <p>{t('请先启用对应的监控插件。', 'Enable the required monitor plugin first.')}</p>
      )}
    </Modal>
  )
}
function Editor({ providers, monitor, preset, onClose }: EditorProps & { providers: ProviderInfo[] }) {
  const { t } = useI18n()
  const [key, setKey] = useState('')
  const admin = useUser().role === 'admin'
  const [allowAll, setAllowAll] = useState(() => hasAddressAccess(monitor))
  const policies = useData<NotificationPolicy[]>('/policies')
  const defaults = monitor ?? preset
  const [type, setType] = useState(defaults?.provider ?? providers[0].id)
  const provider = providers.find((p) => p.id === type)
  const [config, setConfig] = useState<Config>(() =>
    fieldDefaults(provider?.fields ?? [], defaults?.config),
  )
  const [clear, setClear] = useState<string[]>([])
  const [windows, setWindows] = useState<Maintenance[]>(monitor?.windows ?? [])
  const [flap, setFlap] = useState<Monitor['flap']>(monitor?.flap)
  const [dependsOn, setDependsOn] = useState(monitor?.dependsOn ?? [])
  const mutation = useMutation({
    mutationFn: async (form: FormData) => {
      if (!provider) throw new ApiError(409, 'provider_unavailable')
      if (windows.some((w) => !w.startsAt || w.endsAt <= w.startsAt))
        throw new ApiError(400, 'invalid_window')
      const body = {
        name: String(form.get('name')),
        provider: type,
        allowPrivate: admin ? allowAll : (monitor?.allowPrivate ?? false),
        allowReserved: admin ? allowAll : (monitor?.allowReserved ?? false),
        config: fieldValues(provider.fields, config),
        clearSecrets: clear,
        group: String(form.get('group') ?? ''),
        tags: String(form.get('tags') ?? '')
          .split(/[,，]/)
          .map((s) => s.trim())
          .filter(Boolean),
        intervalSec: Number(form.get('intervalSec')),
        timeoutMs: Number(form.get('timeoutMs') ?? 10000),
        retries: Number(form.get('retries') ?? 0),
        failureThreshold: Number(form.get('failureThreshold')),
        responseThresholdMs: Number(form.get('responseThresholdMs') ?? 0),
        severity: form.get('severity'),
        policyId: form.has('policyId') ? form.get('policyId') || null : (monitor?.policyId ?? null),
        windows,
        flap,
        dependsOn,
        expectedWindows: monitor?.windows,
      }
      return request<MonitorSaved>(
        monitor ? '/monitors/' + monitor.id : '/monitors',
        monitor ? 'PUT' : 'POST',
        body,
      )
    },
    onSuccess: (data) => {
      // Deliver the one-time address independently of slower list refreshes.
      if (data.pushKey) setKey(data.pushKey)
      else onClose()
      return invalidate('/monitors', '/overview', '/history')
    },
  })
  if (key) return <PushKey secret={key} onClose={onClose} />
  const close = () => {
    if (!mutation.isPending) onClose()
  }
  const title = monitor ? t('编辑监控', 'Edit monitor') : t('添加监控', 'Add monitor')
  if (!provider)
    return (
      <Modal title={title} onClose={close}>
        <Failure error={new ApiError(409, 'provider_unavailable')} />
      </Modal>
    )
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!mutation.isPending) mutation.mutate(new FormData(e.currentTarget))
  }
  return (
    <Modal wide fixedActions title={title} onClose={close}>
      <form className="flex min-h-0 flex-col" onSubmit={submit}>
        <div className="stack min-h-0 overflow-y-auto overscroll-contain p-4 sm:px-5">
          {preset && (
            <p className="subtle rounded-lg bg-muted p-3">
              {t(
                '已载入常用检测设置。请重新填写目标和凭据，并核对网络权限、依赖和通知策略。',
                'Check settings loaded. Enter the target and credentials, then review network access, dependencies and notifications.',
              )}
            </p>
          )}
          <div className="grid-fields">
            <Field label={t('监控名称', 'Monitor name')}>
              <Input
                name="name"
                required
                placeholder={t('订单 API', 'Orders API')}
                defaultValue={defaults?.name}
                maxLength={120}
                autoFocus
              />
            </Field>
            <Field label={t('监控类型', 'Monitor type')}>
              <select
                className="control"
                value={type}
                disabled={!!monitor}
                onChange={(e) => {
                  const p = providers.find((p) => p.id === e.target.value)!
                  setType(p.id)
                  setAllowAll(false)
                  setConfig(fieldDefaults(p.fields))
                }}
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <fieldset className="min-w-0" disabled={!admin && allowAll}>
            <SchemaForm
              key={type}
              fields={provider.fields}
              values={config}
              set={setConfig}
              stored={monitor?.configuredSecrets}
              clear={clear}
              onClear={setClear}
              control={
                provider.fields.some((f) => f.target) && (
                  <ReservedAddresses
                    checked={allowAll}
                    onChange={setAllowAll}
                    disabled={!admin}
                    compact
                  />
                )
              }
            />
          </fieldset>
          <section className="stack gap-3 border-t pt-4">
            <h3 className="font-semibold">{t('检测设置', 'Check settings')}</h3>
            <div className="grid-fields">
              <Field label={t('检查间隔（秒）', 'Interval (s)')}>
                <Input
                  name="intervalSec"
                  type="number"
                  min={5}
                  max={86400}
                  required
                  defaultValue={defaults?.intervalSec ?? 60}
                />
              </Field>
              <Field label={t('故障阈值（连续失败次数）', 'Failure threshold (checks)')}>
                <Input
                  name="failureThreshold"
                  type="number"
                  min={1}
                  max={100}
                  required
                  defaultValue={defaults?.failureThreshold ?? 2}
                />
              </Field>
              {!provider.push && (
                <>
                  <Field label={t('请求超时（毫秒）', 'Timeout (ms)')}>
                    <Input
                      name="timeoutMs"
                      type="number"
                      min={100}
                      max={maxCheckTimeoutMs}
                      required
                      defaultValue={defaults?.timeoutMs ?? 10000}
                    />
                  </Field>
                  <Field label={t('失败重试次数', 'Retries per check')}>
                    <Input
                      name="retries"
                      type="number"
                      min={0}
                      max={5}
                      required
                      defaultValue={defaults?.retries ?? 1}
                    />
                  </Field>
                  <Field label={t('性能下降阈值（毫秒，0 为关闭）', 'Degraded after (ms, 0 disables)')}>
                    <Input
                      name="responseThresholdMs"
                      type="number"
                      min={0}
                      max={300000}
                      required
                      defaultValue={defaults?.responseThresholdMs ?? 0}
                    />
                  </Field>
                </>
              )}
              <Field label={t('告警等级', 'Severity')}>
                <select
                  name="severity"
                  className="control"
                  defaultValue={defaults?.severity ?? 'Critical'}
                >
                  <option value="Critical">{t('严重', 'Critical')}</option>
                  <option value="Warning">{t('警告', 'Warning')}</option>
                  <option value="Info">{t('信息', 'Info')}</option>
                </select>
              </Field>
              {!!policies.data?.length && (
                <Field
                  className="sm:col-span-2"
                  label={t('独立通知策略', 'Notification policy')}
                  hint={t(
                    '指定独立策略后，此服务不再使用全局规则。',
                    'Selecting a policy overrides the global rules for this service.',
                  )}
                >
                  <select className="control" name="policyId" defaultValue={monitor?.policyId ?? ''}>
                    <option value="">{t('匹配全局规则', 'Match global rules')}</option>
                    {policies.data.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <Field label={t('分组', 'Group')}>
                <Input name="group" defaultValue={defaults?.group} maxLength={80} />
              </Field>
              <Field label={t('标签（逗号分隔）', 'Tags (comma-separated)')}>
                <Input
                  name="tags"
                  defaultValue={defaults?.tags.join(', ')}
                  placeholder="production, api"
                />
              </Field>
            </div>
          </section>
          <FlapFields value={flap} onChange={setFlap} />
          <DependencyFields id={monitor?.id} value={dependsOn} onChange={setDependsOn} />
          <MaintenanceFields windows={windows} set={setWindows} />
        </div>
        {mutation.error && (
          <div className="px-5 pb-3">
            <Failure error={mutation.error} />
          </div>
        )}
        <FormActions
          className="mt-0 shrink-0 px-4 py-3 sm:px-5"
          onClose={close}
          pending={mutation.isPending}
          label={monitor ? t('保存修改', 'Save changes') : t('创建监控', 'Create monitor')}
        />
      </form>
    </Modal>
  )
}
export function AddMonitor() {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus />
        {t('添加监控', 'Add monitor')}
      </Button>
      {open && <MonitorEditor onClose={() => setOpen(false)} />}
    </>
  )
}
