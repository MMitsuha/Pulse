import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { CircleCheck, CircleX, Clock3, Forward, LoaderCircle, RotateCw, Send, Undo2 } from 'lucide-react'
import type { Delivery, DeliveryKind, NotificationChannel } from '@pulse/types'
import { useData, useUser, request, invalidate } from '../../lib/api'
import { deliveryReason } from './reason'
import { useI18n } from '../../lib/i18n'
import { Failure, Empty, Loading, Modal } from '../../components/common'
import { LogPager, useLogPage, queryPath } from '../../components/log-pager'
import { Button } from '../../components/ui/button'

const kinds: Record<DeliveryKind, [string, string]> = {
  initial: ['首次告警', 'Initial'],
  reminder: ['重复提醒', 'Reminder'],
  escalation: ['升级通知', 'Escalation'],
  recovery: ['恢复通知', 'Recovery'],
  resolved: ['手动解决', 'Resolved'],
  test: ['测试发送', 'Test'],
  manual: ['手动重发', 'Resend'],
  fallback: ['备用渠道', 'Fallback'],
}
const deliveryStatuses = {
  sent: { zh: '已送达', en: 'Sent', color: 'var(--success)', icon: CircleCheck },
  failed: { zh: '失败', en: 'Failed', color: 'var(--danger)', icon: CircleX },
  cancelled: { zh: '已取消', en: 'Cancelled', color: 'var(--muted-foreground)', icon: CircleX },
  retry: { zh: '等待重试', en: 'Retrying', color: 'var(--warn)', icon: RotateCw },
  sending: { zh: '发送中', en: 'Sending', color: 'var(--chart)', icon: LoaderCircle },
  pending: { zh: '待发送', en: 'Queued', color: 'var(--muted-foreground)', icon: Clock3 },
}
export function DeliveryState({ item }: { item: Delivery }) {
  const { lang } = useI18n()
  const state = deliveryStatuses[item.status]
  return (
    <span className="row gap-1.5 whitespace-nowrap" style={{ color: state.color }}>
      <state.icon size={14} />
      {state[lang]}
    </span>
  )
}
function DeliveryDetails({
  id,
  open,
  onClose,
}: {
  id: string
  open: (id: string) => void
  onClose: () => void
}) {
  const { t } = useI18n()
  const { data, error } = useData<Delivery>('/deliveries/' + id, true, 10000)
  return (
    <Modal title={t('投递详情', 'Delivery details')} onClose={onClose}>
      {error ? (
        <Failure error={error} />
      ) : !data ? (
        <Loading />
      ) : (
        <DeliveryBody key={id} item={data} open={open} />
      )}
    </Modal>
  )
}
function DeliveryBody({ item, open }: { item: Delivery; open: (id: string) => void }) {
  const { t, time, lang } = useI18n()
  const user = useUser()
  const { parentId } = item
  const retry = useMutation({
    mutationFn: () => request<{ id: string }>('/deliveries/' + item.id + '/resend', 'POST', {}),
    onSuccess: () => invalidate('/deliveries'),
  })
  return (
    <>
      <div className="spread">
        <div className="row min-w-0 font-medium [overflow-wrap:anywhere]">
          <Send size={15} />
          {item.channelName}
        </div>
        <DeliveryState item={item} />
      </div>
      <div className="min-w-0 rounded-lg border bg-muted p-4 [overflow-wrap:anywhere]">
        <h3 className="font-medium">{item.title}</h3>
        {item.body && <p className="mt-2 text-[13px] leading-6 whitespace-pre-line">{item.body}</p>}
      </div>
      <dl className="grid gap-2 text-[13px]">
        {[
          [t('通知类型', 'Type'), t(...kinds[item.kind])],
          [t('创建时间', 'Created'), time(item.createdAt)],
          [t('已尝试', 'Attempts'), item.attempts + ' / ' + item.maxAttempts],
          [
            item.sentAt ? t('送达时间', 'Sent') : t('计划时间', 'Scheduled'),
            time(item.sentAt ?? item.dueAt),
          ],
        ].map(([label, value]) => (
          <div className="spread" key={label}>
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {item.error && (
        <p className="rounded-md bg-[var(--danger-bg)] p-3 text-[13px] text-destructive [overflow-wrap:anywhere]">
          {deliveryReason(item.error, lang)}
        </p>
      )}
      {parentId && (
        <button type="button" className="link w-fit text-[13px]" onClick={() => open(parentId)}>
          {t('查看原投递', 'View original delivery')}
        </button>
      )}
      <Failure error={retry.error} />
      {retry.isSuccess ? (
        <p className="row flex-wrap text-[var(--success)]" role="status">
          <CircleCheck size={16} />
          {t('已创建新的投递记录', 'Resend queued')}
          <button type="button" className="link" onClick={() => open(retry.data.id)}>
            {t('查看重发结果', 'Track resend')}
          </button>
        </p>
      ) : (
        user.role === 'admin' &&
        ['sent', 'failed', 'cancelled'].includes(item.status) && (
          <Button onClick={() => retry.mutate()} disabled={retry.isPending}>
            <Undo2 />
            {t('重新发送一次', 'Resend once')}
          </Button>
        )
      )}
    </>
  )
}
export function Deliveries({ monitorId, incidentId }: { monitorId?: string; incidentId?: string }) {
  const { t, time, lang } = useI18n()
  const [selected, setSelected] = useState('')
  const [status, setStatus] = useState('')
  const [channelId, setChannelId] = useState('')
  const [kind, setKind] = useState('')
  const showFilters = !monitorId && !incidentId
  const channels = useData<NotificationChannel[]>('/channels', showFilters)
  const {
    rows: list,
    error,
    pager,
  } = useLogPage<Delivery>(
    queryPath('/deliveries', { monitorId, incidentId, channelId, kind, status }),
    (item) => item.createdAt,
    15000,
  )
  return (
    <div className="stack">
      {showFilters && (
        <div className="row flex-wrap">
          <select
            className="control w-auto max-w-full sm:max-w-60"
            aria-label={t('筛选渠道', 'Filter channel')}
            value={channelId}
            onChange={(e) => setChannelId(e.target.value)}
          >
            <option value="">{t('全部渠道', 'All channels')}</option>
            {channels.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            {channelId && !channels.data?.some((c) => c.id === channelId) && (
              <option value={channelId}>{t('已移除渠道', 'Removed channel')}</option>
            )}
          </select>
          <select
            className="control w-auto"
            aria-label={t('通知类型', 'Notification type')}
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            <option value="">{t('全部类型', 'All types')}</option>
            {Object.entries(kinds).map(([key, labels]) => (
              <option value={key} key={key}>
                {t(...labels)}
              </option>
            ))}
          </select>
          <select
            className="control w-auto"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            aria-label={t('投递状态', 'Delivery status')}
          >
            <option value="">{t('全部状态', 'All statuses')}</option>
            {Object.entries(deliveryStatuses).map(([k, v]) => (
              <option value={k} key={k}>
                {v[lang]}
              </option>
            ))}
          </select>
        </div>
      )}
      <Failure error={error ?? (showFilters ? channels.error : null)} />
      {!list ? (
        !error && <Loading />
      ) : !list.length ? (
        <Empty icon={<Send />} title={t('没有投递记录', 'No deliveries yet')} />
      ) : (
        <div className="panel divide-y">
          {list.map((row) => (
            <button
              type="button"
              key={row.id}
              className="flex w-full min-w-0 items-center gap-3 p-4 text-left hover:bg-muted"
              onClick={() => setSelected(row.id)}
            >
              <div className="grid size-8 shrink-0 place-items-center rounded-lg border text-muted-foreground">
                <Forward size={16} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{row.title}</div>
                <p className="subtle truncate">
                  {row.channelName} · {t(...kinds[row.kind])} · {time(row.createdAt)}
                </p>
                {row.error && (
                  <div className="truncate text-xs text-destructive">
                    {deliveryReason(row.error, lang)}
                  </div>
                )}
              </div>
              <DeliveryState item={row} />
            </button>
          ))}
        </div>
      )}
      <LogPager pager={pager} />
      {selected && <DeliveryDetails id={selected} open={setSelected} onClose={() => setSelected('')} />}
    </div>
  )
}
