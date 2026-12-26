import { maxCheckTimeoutMs } from '@pulse/types'
import { Field } from '../../components/common'
import { Input } from '../../components/ui/input'
import { severityLabels, useI18n } from '../../lib/i18n'

const limits = {
  intervalSec: { min: 5, max: 86400 },
  timeoutMs: { min: 100, max: maxCheckTimeoutMs },
  retries: { min: 0, max: 5 },
  failureThreshold: { min: 1, max: 100 },
  responseThresholdMs: { min: 0, max: 300000 },
}

export function CheckNumber({
  name,
  label,
  defaultValue,
}: {
  name: keyof typeof limits
  label: string
  defaultValue?: number
}) {
  const { t } = useI18n()
  // Bulk edits leave unspecified settings unchanged, including when zero is valid.
  return (
    <Field label={label}>
      <Input
        name={name}
        type="number"
        {...limits[name]}
        required={defaultValue !== undefined}
        defaultValue={defaultValue}
        placeholder={defaultValue === undefined ? t('保持不变', 'No change') : undefined}
      />
    </Field>
  )
}

export function SeverityOptions() {
  const { lang } = useI18n()
  return Object.entries(severityLabels).map(([value, label]) => (
    <option key={value} value={value}>
      {label[lang]}
    </option>
  ))
}
