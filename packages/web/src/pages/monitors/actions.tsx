import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { RefreshCw, Pause, Play, Pencil, Copy, Trash2 } from 'lucide-react'
import type { Monitor } from '@pulse/types'
import { request, invalidate, useUser } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { Failure, FormActions, IconButton, Modal } from '../../components/common'
import { Button } from '../../components/ui/button'
import { ChangeButton } from './changes'
import { MaintenanceAction } from './maintenance'

type Action = 'pause' | 'resume' | 'delete' | 'check'
function suspended(m: Monitor) {
  return m.status === 'PAUSED' || m.status === 'MAINTENANCE'
}
function useBulk(monitors: Monitor[], onSuccess?: (action: Action) => void) {
  return useMutation({
    mutationFn: (action: Action) =>
      request('/monitors/bulk', 'POST', { ids: monitors.map((m) => m.id), action }),
    onSuccess: async (_, action) => {
      await invalidate('/monitors', '/overview', '/incidents')
      onSuccess?.(action)
    },
  })
}
export function MonitorActions({
  monitor: m,
  onEdit,
  onCopy,
  expanded = false,
}: {
  monitor: Monitor
  onEdit: (monitor: Monitor) => void
  onCopy: (monitor: Monitor) => void
  expanded?: boolean
}) {
  const { t } = useI18n(),
    user = useUser()
  const op = useBulk([m])
  if (user.role === 'viewer') return null
  const paused = m.status === 'PAUSED'
  return (
    <div className="row flex-wrap gap-1">
      {expanded && (
        <Button
          variant="outline"
          size="sm"
          disabled={suspended(m) || op.isPending}
          onClick={() => op.mutate('check')}
        >
          <RefreshCw />
          {t('立即检测', 'Check now')}
        </Button>
      )}
      {expanded && <MaintenanceAction monitors={[m]} disabled={op.isPending} />}
      <IconButton
        label={paused ? t('恢复', 'Resume') : t('暂停', 'Pause')}
        disabled={op.isPending}
        onClick={() => op.mutate(paused ? 'resume' : 'pause')}
      >
        {paused ? <Play /> : <Pause />}
      </IconButton>
      <IconButton label={t('编辑监控', 'Edit monitor')} onClick={() => onEdit(m)}>
        <Pencil />
      </IconButton>
      <IconButton label={t('复制监控', 'Duplicate monitor')} onClick={() => onCopy(m)}>
        <Copy />
      </IconButton>
      <Failure error={op.error} />
    </div>
  )
}
export function BulkActions({
  monitors,
  clear,
  onDelete,
}: {
  monitors: Monitor[]
  clear?: () => void
  onDelete?: () => void
}) {
  const { t } = useI18n()
  const [confirm, setConfirm] = useState(false)
  const op = useBulk(monitors, (action) => {
    if (action === 'delete') onDelete?.()
    setConfirm(false)
    clear?.()
  })
  function dismiss() {
    if (!op.isPending) setConfirm(false)
  }
  return (
    <fieldset
      className="row min-w-0 flex-wrap"
      disabled={op.isPending}
      aria-label={t('监控操作', 'Monitor actions')}
    >
      {clear && (
        <>
          <span className="mr-2 font-medium">
            {monitors.length} {t('项已选', 'selected')}
          </span>
          <ChangeButton monitors={monitors} done={clear} />
          <Button
            size="sm"
            variant="outline"
            disabled={monitors.some(suspended)}
            onClick={() => op.mutate('check')}
          >
            <RefreshCw />
            {t('立即检测', 'Check now')}
          </Button>
          <MaintenanceAction monitors={monitors} done={clear} />
          <Button size="sm" variant="outline" onClick={() => op.mutate('pause')}>
            <Pause />
            {t('暂停', 'Pause')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => op.mutate('resume')}>
            <Play />
            {t('恢复', 'Resume')}
          </Button>
        </>
      )}
      <Button
        size="sm"
        variant="outline"
        className="text-destructive"
        onClick={() => {
          op.reset()
          setConfirm(true)
        }}
      >
        <Trash2 />
        {t('删除', 'Delete')}
      </Button>
      {clear && (
        <Button size="sm" variant="ghost" onClick={clear}>
          {t('取消选择', 'Clear')}
        </Button>
      )}
      {!confirm && <Failure error={op.error} />}
      {confirm && (
        <Modal
          title={t('删除监控', monitors.length === 1 ? 'Delete monitor' : 'Delete monitors')}
          onClose={dismiss}
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              if (!op.isPending) op.mutate('delete')
            }}
          >
            <p>
              {t(
                '将删除所选的 ' + monitors.length + ' 个监控及其检测记录和故障历史。此操作无法撤销。',
                `Delete ${monitors.length} ${monitors.length === 1 ? 'monitor' : 'monitors'} including check and incident history? This action is permanent.`,
              )}
            </p>
            <Failure error={op.error} />
            <FormActions
              onClose={dismiss}
              danger
              pending={op.isPending}
              label={t('确认删除', 'Confirm deletion')}
            />
          </form>
        </Modal>
      )}
    </fieldset>
  )
}
