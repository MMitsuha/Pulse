import { Button } from '../../components/ui/button'
import { useI18n } from '../../lib/i18n'

const pageSize = 40

export function monitorPage<T>(items: T[], page: number) {
  const pages = Math.ceil(items.length / pageSize)
  const current = Math.max(0, Math.min(page, pages - 1))
  const start = current * pageSize
  const visible = items.slice(start, start + pageSize)
  const range = pages > 1 ? `${start + 1}–${start + visible.length} / ` : ''
  return { pages, current, visible, range }
}

export function MonitorPager({
  current,
  pages,
  onChange,
}: {
  current: number
  pages: number
  onChange: (page: number) => void
}) {
  const { t } = useI18n()
  if (pages < 2) return null
  return (
    <div className="row">
      <Button size="sm" variant="outline" disabled={!current} onClick={() => onChange(current - 1)}>
        {t('上一页', 'Previous')}
      </Button>
      <span className="subtle" aria-live="polite">
        {current + 1} / {pages}
      </span>
      <Button
        size="sm"
        variant="outline"
        disabled={current + 1 === pages}
        onClick={() => onChange(current + 1)}
      >
        {t('下一页', 'Next')}
      </Button>
    </div>
  )
}
