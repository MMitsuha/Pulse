import { useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { useI18n } from '../../lib/i18n'
import { cn } from '../../lib/utils'
import { Button } from './button'

export function Modal({
  title,
  description,
  onClose,
  children,
  wide = false,
  fixedActions = false,
}: {
  title: string
  description?: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
  fixedActions?: boolean
}) {
  const { t } = useI18n()
  // Editors mount on demand, so there is no Dialog.Trigger to restore focus to.
  const [opener] = useState(() => document.activeElement)
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/35 animate-in fade-in-0" />
        <Dialog.Content
          {...(!description && { 'aria-describedby': undefined })}
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (
              opener instanceof HTMLElement &&
              opener.isConnected &&
              document.activeElement === document.body
            )
              opener.focus({ preventScroll: true })
          }}
          className={cn(
            'fixed top-1/2 left-1/2 z-50 max-h-[90dvh] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-lg border bg-background shadow-lg outline-none animate-in fade-in-0 zoom-in-95 duration-200',
            wide ? 'sm:max-w-2xl' : 'sm:max-w-lg',
            fixedActions
              ? 'flex flex-col overflow-hidden'
              : 'grid grid-cols-1 gap-4 overflow-y-auto p-5 sm:p-6',
          )}
        >
          <div
            className={cn(
              'flex flex-col gap-2 pr-8 [overflow-wrap:anywhere]',
              fixedActions && 'shrink-0 border-b py-4 pr-12 pl-4 sm:pl-5',
            )}
          >
            <Dialog.Title className="text-lg leading-tight font-semibold">{title}</Dialog.Title>
            {description && (
              <Dialog.Description className="text-sm text-muted-foreground">
                {description}
              </Dialog.Description>
            )}
          </div>
          {children}
          <Dialog.Close asChild>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={t('关闭', 'Close')}
              className="absolute top-2 right-2 text-muted-foreground"
            >
              <X />
            </Button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
