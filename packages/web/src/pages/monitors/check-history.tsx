import { useState } from 'react'
import { Download, LoaderCircle } from 'lucide-react'
import { useMutation } from '@tanstack/react-query'
import type { Sample } from '@pulse/types'
import { Button } from '../../components/ui/button'
import { Failure } from '../../components/common'
import { useI18n } from '../../lib/i18n'
import { request } from '../../lib/api'
import { downloadFile } from '../../lib/download'
import { checksCsv } from '../../lib/checks-csv'
import { LogPager, useLogPage, queryPath } from '../../components/log-pager'
import { Checks } from './checks'

const maxExport = 2000
export function CheckHistory({ monitorId }: { monitorId: string }) {
  const { t } = useI18n()
  const [outcome, setOutcome] = useState('')
  const [range, setRange] = useState('')
  const base = '/monitors/' + monitorId + '/results'
  const { rows, error, pager } = useLogPage<Sample>(
    queryPath(base, { range, outcome }),
    (sample) => sample.at,
    30000,
  )
  const download = useMutation({
    async mutationFn() {
      const matches = await request<Sample[]>(
        queryPath(base, { range, outcome, limit: String(maxExport) }),
      )
      const csv = checksCsv(matches)
      downloadFile(
        new Blob([csv], { type: 'text/csv;charset=utf-8' }),
        'pulse-checks-' +
          monitorId +
          '-' +
          (outcome || 'all') +
          '-' +
          new Date().toISOString().slice(0, 10) +
          '.csv',
      )
      return matches.length
    },
  })
  return (
    <>
      <div className="spread px-4 py-3 sm:px-5">
        <div className="row min-w-0 flex-wrap">
          <select
            className="control h-8 w-auto text-[13px]"
            aria-label={t('筛选检测结果', 'Filter check results')}
            value={outcome}
            onChange={(e) => {
              setOutcome(e.target.value)
              download.reset()
            }}
          >
            <option value="">{t('全部结果', 'All outcomes')}</option>
            <option value="failed">{t('失败', 'Failed')}</option>
            <option value="passed">{t('正常', 'Passed')}</option>
            <option value="degraded">{t('性能下降', 'Degraded')}</option>
            <option value="retried">{t('发生重试', 'Retried')}</option>
          </select>
          <select
            className="control h-8 w-auto text-[13px]"
            aria-label={t('检测记录时间范围', 'Check history period')}
            value={range}
            onChange={(e) => {
              setRange(e.target.value)
              download.reset()
            }}
          >
            <option value="">{t('全部时间', 'All time')}</option>
            <option value="1h">{t('近 1 小时', 'Last hour')}</option>
            <option value="24h">{t('近 24 小时', 'Last 24 hours')}</option>
            <option value="7d">{t('近 7 天', 'Last 7 days')}</option>
            <option value="30d">{t('近 30 天', 'Last 30 days')}</option>
          </select>
        </div>
        <div className="row ml-auto flex-wrap justify-end">
          {download.data !== undefined && (
            <span className="subtle" role="status">
              {t(
                '已导出' + (download.data === maxExport ? '最近' : '') + ' ' + download.data + ' 条',
                'Exported ' + (download.data === maxExport ? 'latest ' : '') + download.data + ' checks',
              )}
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            title={t('导出符合筛选条件的最近 2,000 条记录', 'Export up to 2,000 latest matching checks')}
            disabled={!rows?.length || !!error || download.isPending}
            onClick={() => download.mutate()}
          >
            {download.isPending ? <LoaderCircle className="animate-spin" /> : <Download />}
            {t('导出 CSV', 'Export CSV')}
          </Button>
        </div>
      </div>
      {(download.error || error) && (
        <div className="px-4 pb-3 sm:px-5">
          <Failure error={download.error ?? error} />
        </div>
      )}
      {(rows || !error) && <Checks data={rows} />}
      {(pager.hasNext || pager.page > 1) && (
        <div className="border-t px-4 py-3 sm:px-5">
          <LogPager pager={pager} />
        </div>
      )}
    </>
  )
}
