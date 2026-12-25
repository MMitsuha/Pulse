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
function useBulk(ids: string[], onSuccess?: () => void) {
  return useMutation({
    mutationFn: (action: Action) => request('/monitors/bulk', 'POST', { ids, action }),
    onSuccess: async () => {
      await invalidate('/monitors', '/overview', '/incidents')
      onSuccess?.()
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
  const op = useBulk([m.id])
  if (user.role === 'viewer') return null
  const paused = m.status === 'PAUSED'
  return (
    <div className="row flex-wrap gap-1">
      {expanded && (
        <Button
          variant="outline"
          size="sm"
          disabled={paused || m.status === 'MAINTENANCE' || op.isPending}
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
  ids,
  monitors,
  clear,
  onDelete,
}: {
  ids: string[]
  monitors?: Monitor[]
  clear: () => void
  onDelete?: () => void
}) {
  const { t } = useI18n()
  const [confirm, setConfirm] = useState(false)
  const op = useBulk(ids, () => {
    if (confirm) onDelete?.()
    setConfirm(false)
    clear()
  })
  return (
    <div className="row flex-wrap">
      {!onDelete && (
        <>
          <span className="mr-2 font-medium">
            {ids.length} {t('项已选', 'selected')}
          </span>
          {monitors && <ChangeButton monitors={monitors} done={clear} />}
          <Button
            size="sm"
            variant="outline"
            disabled={
              op.isPending || monitors?.some((m) => m.status === 'PAUSED' || m.status === 'MAINTENANCE')
            }
            onClick={() => op.mutate('check')}
          >
            <RefreshCw />
            {t('立即检测', 'Check now')}
          </Button>
          {monitors && <MaintenanceAction monitors={monitors} done={clear} disabled={op.isPending} />}
          <Button size="sm" disabled={op.isPending} variant="outline" onClick={() => op.mutate('pause')}>
            <Pause />
            {t('暂停', 'Pause')}
          </Button>
          <Button
            size="sm"
            disabled={op.isPending}
            variant="outline"
            onClick={() => op.mutate('resume')}
          >
            <Play />
            {t('恢复', 'Resume')}
          </Button>
        </>
      )}
      <Button size="sm" variant="outline" className="text-destructive" onClick={() => setConfirm(true)}>
        <Trash2 />
        {t('删除', 'Delete')}
      </Button>
      {!onDelete && (
        <Button size="sm" variant="ghost" onClick={clear}>
          {t('取消选择', 'Clear')}
        </Button>
      )}
      {!confirm && <Failure error={op.error} />}
      {confirm && (
        <Modal title={t('删除监控', 'Delete monitors')} onClose={() => setConfirm(false)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              op.mutate('delete')
            }}
          >
            <p>
              {t(
                '将删除所选的 ' + ids.length + ' 个监控及其检测记录和故障历史。此操作无法撤销。',
                'Delete ' +
                  ids.length +
                  ' monitor(s) including check and incident history? This action is permanent.',
              )}
            </p>
            <Failure error={op.error} />
            <FormActions
              onClose={() => setConfirm(false)}
              danger
              pending={op.isPending}
              label={t('确认删除', 'Confirm deletion')}
            />
          </form>
        </Modal>
      )}
    </div>
  )
}
