import type { ReactNode } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Failure, FormActions, Modal } from '../../components/common'
import { invalidate, request } from '../../lib/api'

export function NotificationEditor({
  title,
  path,
  id,
  values,
  disabled,
  error,
  close,
  children,
}: {
  title: string
  path: '/rules' | '/policies' | '/channels'
  id?: string
  values: (fields: FormData) => object
  disabled: boolean
  error?: Error | null
  close: (saved: boolean) => void
  children: ReactNode
}) {
  const save = useMutation({
    mutationFn: (fields: FormData) =>
      request(id ? path + '/' + id : path, id ? 'PUT' : 'POST', values(fields)),
    onSuccess: async () => {
      await invalidate(path)
      close(true)
    },
  })
  const dismiss = () => {
    if (!save.isPending) close(false)
  }
  const failure = save.error ?? error
  return (
    <Modal fixedActions wide title={title} onClose={dismiss}>
      <form
        className="flex min-h-0 flex-col"
        aria-busy={save.isPending}
        onChange={save.error ? save.reset : undefined}
        onSubmit={(e) => {
          e.preventDefault()
          if (!disabled && !save.isPending) save.mutate(new FormData(e.currentTarget))
        }}
      >
        <div className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:px-5">
          <fieldset className="stack" disabled={save.isPending}>
            {children}
          </fieldset>
        </div>
        {failure && (
          <div className="px-4 pb-3 sm:px-5">
            <Failure error={failure} />
          </div>
        )}
        <fieldset className="min-w-0 shrink-0" disabled={save.isPending}>
          <FormActions
            className="mt-0 px-4 py-3 sm:px-5"
            onClose={dismiss}
            pending={save.isPending}
            disabled={disabled}
          />
        </fieldset>
      </form>
    </Modal>
  )
}
