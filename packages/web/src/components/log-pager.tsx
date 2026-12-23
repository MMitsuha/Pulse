import { useEffect, useState } from 'react'
import { canKeepData, useData } from '../lib/api'
import { useI18n } from '../lib/i18n'
import { Button } from './ui/button'

interface Pager {
  page: number
  hasNext: boolean
  previous: () => void
  next: () => void
}

export function queryPath(base: string, filters: Record<string, string | undefined>) {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value)
  const query = params.toString()
  return query ? base + '?' + query : base
}

export function useLogPage<T extends { id: string }>(
  path: string,
  at: (row: T) => number,
  refresh: number,
  size = 50,
) {
  const [trail, setTrail] = useState<string[]>([])
  const [currentPath, setCurrentPath] = useState(path)
  const cursors = path === currentPath ? trail : []
  useEffect(() => {
    setCurrentPath(path)
    setTrail([])
  }, [path])
  const before = cursors.at(-1)
  // Share the unfiltered first checks request with the chart and timeline.
  const shared = !before && path.endsWith('/results')
  const query = shared
    ? path
    : path +
      (path.includes('?') ? '&' : '?') +
      'limit=' +
      (size + 1) +
      (before ? '&before=' + encodeURIComponent(before) : '')
  const { data, error, isFetching } = useData<T[]>(query, true, shared ? undefined : refresh)
  // The last item may resolve, change status or expire while viewing an older page.
  useEffect(() => {
    if (before && !isFetching && !error && data?.length === 0)
      setTrail((prev) => (prev.at(-1) === before ? prev.slice(0, -1) : prev))
  }, [before, isFetching, error, data?.length])
  const rows = canKeepData(error) ? data?.slice(0, size) : undefined
  const last = rows?.at(-1)
  const pager: Pager = {
    page: cursors.length + 1,
    hasNext: !!data && data.length > size,
    next: () => {
      if (last && pager.hasNext) setTrail([...cursors, at(last) + ':' + last.id])
    },
    previous: () => setTrail(cursors.slice(0, -1)),
  }
  return { rows, error, pager }
}

export function LogPager({ pager }: { pager: Pager }) {
  const { t } = useI18n()
  if (!pager.hasNext && pager.page === 1) return null
  return (
    <div className="row justify-end gap-3">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pager.page === 1}
        onClick={pager.previous}
      >
        {t('上一页', 'Previous')}
      </Button>
      <span className="subtle" aria-live="polite">
        {t('第 ' + pager.page + ' 页', 'Page ' + pager.page)}
      </span>
      <Button type="button" variant="outline" size="sm" disabled={!pager.hasNext} onClick={pager.next}>
        {t('下一页', 'Next')}
      </Button>
    </div>
  )
}
