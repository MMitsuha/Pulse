import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Layers, Trash2 } from 'lucide-react'
import {
  monitorPresetSchema,
  type Monitor,
  type MonitorPreset,
  type MonitorTemplate,
} from '@pulse/types'
import { Failure, Field, FormActions, IconButton, Loading, Modal } from '../../components/common'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { DeleteItem } from '../../components/confirm'
import { canKeepData, invalidate, request, useData } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { MonitorEditor } from './editor'

const path = '/monitor-templates'
// The draft belongs to the page. A live filter may remove the source row
// before the operator saves the copy or reads a one-time heartbeat key.
export function useCopyMonitor() {
  const { t } = useI18n()
  const [preset, setPreset] = useState<MonitorPreset>()
  return {
    copy(monitor: Monitor) {
      const safe = monitorPresetSchema.safeParse(monitor)
      const defaults = safe.success ? safe.data : monitorPresetSchema.parse({ ...monitor, config: {} })
      const name = monitor.name.slice(0, 112).replace(/[\uD800-\uDBFF]$/, '') + t(' 副本', ' (copy)')
      setPreset({ ...defaults, name })
    },
    editor: preset && <MonitorEditor preset={preset} onClose={() => setPreset(undefined)} />,
  }
}
export function SaveTemplate({ monitor }: { monitor: Monitor }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const save = useMutation({
    mutationFn: (name: string) => request(path, 'POST', { name, monitorId: monitor.id }),
    onSuccess: () => {
      setOpen(false)
      return invalidate(path)
    },
  })
  function close() {
    if (!save.isPending) setOpen(false)
  }
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        onClick={() => {
          save.reset()
          setOpen(true)
        }}
      >
        <Layers />
        {t('另存为模板', 'Save as template')}
      </Button>
      {save.isSuccess && (
        <span role="status" className="subtle">
          {t('已保存至监控模板', 'Monitor template saved')}
        </span>
      )}
      {open && (
        <Modal title={t('另存为模板', 'Save as template')} onClose={close}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              if (!save.isPending) save.mutate(String(new FormData(e.currentTarget).get('name')))
            }}
          >
            <Field label={t('模板名称', 'Template name')}>
              <Input
                name="name"
                defaultValue={monitor.name}
                autoFocus
                required
                maxLength={120}
                pattern=".*\S.*"
              />
            </Field>
            <p className="subtle">
              {t(
                '管理员和运维人员可以使用此模板。保留监控类型、常用检测设置、标签和分组，不保存目标、凭据、网络授权、维护计划、依赖或通知策略。',
                'Admins and operators can reuse the type, common check settings, tags and group. Targets, secrets, network access, schedules, dependencies and policies are excluded.',
              )}
            </p>
            <Failure error={save.error} />
            <FormActions onClose={close} pending={save.isPending} />
          </form>
        </Modal>
      )}
    </>
  )
}
export function MonitorTemplates() {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [preset, setPreset] = useState<MonitorTemplate>()
  const [deleting, setDeleting] = useState<MonitorTemplate>()
  const { data: cached, error } = useData<MonitorTemplate[]>(path, open)
  const data = canKeepData(error) ? cached : undefined
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Layers />
        {t('监控模板', 'Monitor templates')}
      </Button>
      {open && (
        <Modal title={t('监控模板', 'Monitor templates')} onClose={() => setOpen(false)}>
          <Failure error={error} />
          {!data && !error && <Loading />}
          {data && !data.length && (
            <p className="subtle">
              {t(
                '在监控详情的「配置」中，点击「另存为模板」即可复用检测设置。',
                'Open a monitor’s Configuration and choose Save as template to reuse check settings.',
              )}
            </p>
          )}
          {data?.map((item) => (
            <div className="spread border-b pb-3 last:border-0" key={item.id}>
              <div className="min-w-0">
                <p className="truncate font-medium" title={item.name}>
                  {item.name}
                </p>
                <p className="subtle truncate">
                  {item.provider.toUpperCase()} · {item.intervalSec}s · {t('故障阈值 ', 'Threshold ')}
                  {item.failureThreshold}
                </p>
              </div>
              <div className="row">
                <Button
                  size="sm"
                  onClick={() => {
                    setOpen(false)
                    setPreset(item)
                  }}
                >
                  {t('使用模板', 'Use template')}
                </Button>
                <IconButton
                  label={t('删除模板 ', 'Delete template ') + item.name}
                  onClick={() => setDeleting(item)}
                >
                  <Trash2 />
                </IconButton>
              </div>
            </div>
          ))}
        </Modal>
      )}
      {deleting && (
        <DeleteItem
          name={deleting.name}
          path={path + '/' + deleting.id}
          onClose={() => setDeleting(undefined)}
        />
      )}
      {preset && <MonitorEditor preset={{ ...preset, name: '' }} onClose={() => setPreset(undefined)} />}
    </>
  )
}
