import type { FlapSettings, Monitor } from '@pulse/types'
import { CheckBox, Field } from '../../components/common'
import { Input } from '../../components/ui/input'
import { useI18n } from '../../lib/i18n'
export function FlapFields({
  value,
  onChange,
}: {
  value?: FlapSettings | null
  onChange: (next: FlapSettings | null) => void
}) {
  const { t } = useI18n()
  return (
    <section className="stack border-t pt-4">
      <CheckBox
        checked={!!value}
        onChange={(on) =>
          onChange(on ? { windowSec: 900, changes: 4, stableSec: 300, suppress: true } : null)
        }
      >
        {t('检测服务抖动', 'Detect flapping')}
      </CheckBox>
      {value && (
        <>
          <div className="grid-fields">
            {(
              [
                ['windowSec', t('观察窗口（秒）', 'Window (s)'), 10, 86400],
                ['changes', t('状态变化次数', 'Transitions'), 2, 100],
                ['stableSec', t('稳定时间（秒）', 'Stable period (s)'), 5, 86400],
              ] as const
            ).map(([key, label, min, max]) => (
              <Field key={key} label={label}>
                <Input
                  type="number"
                  min={min}
                  max={max}
                  required
                  value={value[key] || ''}
                  onChange={(e) => onChange({ ...value, [key]: Number(e.target.value) })}
                />
              </Field>
            ))}
          </div>
          <CheckBox checked={value.suppress} onChange={(suppress) => onChange({ ...value, suppress })}>
            {t('抖动时暂缓重复告警，稳定后重新判断', 'Defer repeated alerts until stable')}
          </CheckBox>
        </>
      )}
    </section>
  )
}
export function Flapping({ monitor }: { monitor: Monitor }) {
  const { t } = useI18n()
  return monitor.flapping ? (
    <span className="chip text-[var(--warn)]">
      {t('抖动', 'Flapping')} · {monitor.transitions}
    </span>
  ) : null
}
