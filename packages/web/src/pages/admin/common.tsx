import { useState, type FormEvent, type ReactNode } from 'react'
import { CheckCircle2, RefreshCw, Search } from 'lucide-react'
import type { Role } from '@pulse/types'
import { Failure, FormActions, Modal } from '../../components/common'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { invalidate, request } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { cn } from '../../lib/utils'

// Keep passwords and one-time values out of the shared query and mutation caches.
export function useSubmission() {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>()
  function submit(work: (fields: FormData, form: HTMLFormElement) => Promise<void>) {
    return async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault()
      if (pending) return
      setPending(true)
      setError(undefined)
      try {
        await work(new FormData(event.currentTarget), event.currentTarget)
      } catch (cause) {
        setError(cause)
      } finally {
        setPending(false)
      }
    }
  }
  return { submit, pending, error }
}

export function RoleBadge({ role }: { role: Role }) {
  const { t } = useI18n()
  const name = {
    admin: t('管理员', 'Admin'),
    operator: t('运维人员', 'Operator'),
    viewer: t('只读用户', 'Viewer'),
  }
  return (
    <span
      className={cn(
        'chip shrink-0',
        role === 'admin' && 'border-transparent bg-tint text-[var(--chart)]',
      )}
    >
      {name[role]}
    </span>
  )
}

export function Success({ children }: { children: ReactNode }) {
  return (
    <div
      role="status"
      className="row items-start rounded-lg bg-[var(--success-bg)] px-3 py-2.5 text-[13px] leading-5 text-[var(--success)]"
    >
      <CheckCircle2 size={16} className="mt-0.5" />
      <div>{children}</div>
    </div>
  )
}

export function SearchBox({
  value,
  set,
  label,
}: {
  value: string
  set: (text: string) => void
  label: string
}) {
  return (
    <div className="relative min-w-0 flex-1">
      <Search className="absolute top-2.5 left-3 text-muted-foreground" size={16} />
      <Input
        className="pl-9"
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => set(e.target.value)}
      />
    </div>
  )
}

export function Refresh({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const { t } = useI18n()
  return (
    <Button variant="outline" size="sm" disabled={busy} onClick={onClick}>
      <RefreshCw className={busy ? 'animate-spin' : ''} />
      {t('刷新', 'Refresh')}
    </Button>
  )
}

export function ConfirmRemoval({
  title,
  name,
  description,
  path,
  onClose,
}: {
  title: string
  name: string
  description: string
  path: string
  onClose: () => void
}) {
  const action = useSubmission()
  const close = () => {
    if (!action.pending) onClose()
  }
  return (
    <Modal title={title} onClose={close}>
      <form
        className="stack"
        onSubmit={action.submit(async () => {
          await request(path, 'DELETE')
          await invalidate(path.slice(0, path.lastIndexOf('/')), '/audit')
          onClose()
        })}
      >
        <p className="rounded-lg border bg-sidebar p-3 font-medium [overflow-wrap:anywhere]">{name}</p>
        <p className="leading-6">{description}</p>
        <Failure error={action.error} />
        <FormActions onClose={close} pending={action.pending} label={title} danger />
      </form>
    </Modal>
  )
}
