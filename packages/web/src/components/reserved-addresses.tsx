import { useI18n } from '../lib/i18n'

interface Grants {
  allowPrivate: boolean
  allowReserved: boolean
  allowFakeIp?: boolean
}

export function hasAddressAccess(grants?: Grants) {
  return !!(grants?.allowPrivate || grants?.allowFakeIp || grants?.allowReserved)
}

export function ReservedAddresses({
  checked,
  onChange,
  disabled = false,
  compact = false,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
  compact?: boolean
}) {
  const { t } = useI18n()
  const label = t('允许所有保留地址', 'Allow all reserved addresses')
  const hint = t(
    '包括内网、回环、Fake-IP 和其他保留地址',
    'Includes private, loopback, Fake-IP and other reserved addresses',
  )
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      title={disabled ? t('仅管理员可修改', 'Only admins can change this setting') : hint}
      className={
        'group row min-w-0 gap-3 text-left disabled:opacity-60 ' +
        (compact ? 'min-h-8' : 'w-full justify-between py-3')
      }
      onClick={() => onChange(!checked)}
    >
      <span className="min-w-0 text-[13px] font-medium">
        {label}
        {!compact && (
          <span className="mt-0.5 block text-xs leading-5 font-normal text-muted-foreground">
            {hint}
          </span>
        )}
      </span>
      <span
        aria-hidden="true"
        className="flex h-5 w-9 shrink-0 items-center rounded-full bg-neutral-400 p-0.5 group-aria-checked:bg-primary dark:bg-neutral-600 dark:group-aria-checked:bg-primary"
      >
        <span className="size-4 rounded-full bg-white shadow-xs group-aria-checked:translate-x-4" />
      </span>
    </button>
  )
}
