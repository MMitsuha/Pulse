import { useState } from 'react'
import type { Sample } from '@pulse/types'
import { useI18n } from '../../lib/i18n'
import { messages } from '../../components/monitor-status'
import { CheckResult, checkDuration, checkState } from './checks'

export function Timeline({ samples }: { samples: Sample[] }) {
  const { t, lang, time } = useI18n()
  const [active, setActive] = useState<string>()
  if (!samples.length) return null
  const items = samples.slice(0, 72).reverse()
  const current = items.find((item) => item.id === active) ?? samples[0]
  return (
    <section className="check-history">
      <div className="row gap-3">
        <span className="shrink-0 text-xs text-muted-foreground">
          {t(
            `最近 ${items.length} 次`,
            items.length === 1 ? 'Last check' : `Last ${items.length} checks`,
          )}
        </span>
        <div
          className="row min-w-0 flex-1 gap-px sm:gap-1"
          role="group"
          aria-label={t('检测记录', 'Check history')}
          onMouseLeave={() => setActive(undefined)}
        >
          {items.map((item, index) => {
            const state = checkState(item)
            const label = [
              time(item.at),
              state[lang],
              checkDuration(item.latencyMs),
              messages(item.message, lang),
            ].join(' · ')
            return (
              <button
                type="button"
                key={item.id}
                className="check-mark"
                style={{ background: state.bar }}
                aria-label={label}
                title={label}
                aria-pressed={item === current}
                onMouseEnter={() => setActive(item.id)}
                onClick={() => setActive(item.id)}
                onFocus={() => setActive(item.id)}
                tabIndex={item === current ? 0 : -1}
                onKeyDown={(e) => {
                  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                  e.preventDefault()
                  const next = index + (e.key === 'ArrowRight' ? 1 : -1)
                  e.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
                }}
              />
            )
          })}
        </div>
      </div>
      <div className="row flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <CheckResult sample={current} />
        <span>{checkDuration(current.latencyMs)}</span>
        <time dateTime={new Date(current.at).toISOString()}>{time(current.at)}</time>
      </div>
    </section>
  )
}
