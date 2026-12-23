import { Activity } from 'lucide-react'
import type { StatusPageInput } from '@pulse/types'
import { Failure } from '../../components/common'
import { ApiError } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { cn } from '../../lib/utils'

export function PageMark({
  page,
  large = false,
}: {
  page: Pick<StatusPageInput, 'logo' | 'themeColor'>
  large?: boolean
}) {
  const size = large ? 'size-12' : 'size-10'
  return page.logo ? (
    <img className={cn('shrink-0 rounded-lg object-contain', size)} src={page.logo} alt="" />
  ) : (
    <div
      className={cn('grid shrink-0 place-items-center rounded-xl border', size)}
      style={{
        background: 'color-mix(in srgb, ' + page.themeColor + ' 14%, var(--background))',
        borderColor: 'color-mix(in srgb, ' + page.themeColor + ' 34%, var(--border))',
      }}
    >
      <Activity size={large ? 26 : 21} aria-hidden />
    </div>
  )
}

export function StatusError({ error }: { error: unknown }) {
  const { t } = useI18n()
  const messages: Record<string, string> = {
    slug_taken: t('这个公开地址已被占用，请更换。', 'This address is already in use. Choose another.'),
    invalid_logo: t(
      '请选择有效的 PNG 图片，最大 128 KiB，宽高不超过 1024 像素。',
      'Choose a valid PNG up to 128 KiB and 1024 × 1024 pixels.',
    ),
    missing_monitor: t(
      '有监控已被移除，请更换或删除对应服务。',
      'Replace or remove the service whose monitor was deleted.',
    ),
    invalid_window: t('结束时间必须晚于开始时间。', 'The end must be after the start.'),
  }
  const message = error instanceof ApiError ? messages[error.message] : undefined
  return message ? (
    <p className="rounded-md bg-[var(--danger-bg)] px-3 py-2 text-[13px] text-destructive" role="alert">
      {message}
    </p>
  ) : (
    <Failure error={error} />
  )
}
