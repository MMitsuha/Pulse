import { useId, useState } from 'react'
import { ArrowDown, ArrowUp, Layers, Megaphone, Plus, Trash2 } from 'lucide-react'
import {
  statusNoticeLimit,
  statusServiceLimit,
  statusLabelMaxLength,
  type Monitor,
  type StatusNotice,
  type StatusPageInput,
} from '@pulse/types'
import { Failure, Field, IconButton, Loading } from '../../components/common'
import { Input } from '../../components/ui/input'
import { Button } from '../../components/ui/button'
import { canKeepData, useData } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { localDate } from '../../lib/utils'
import { ServiceActions } from './service-actions'
import { serviceAdditions } from './service-additions'
import { createServiceLabels } from './service-labels'

type Services = StatusPageInput['services']

export function ServiceFields({
  services,
  onChange,
}: {
  services: Services
  onChange: (services: Services) => void
}) {
  const { t } = useI18n()
  const groups = useId()
  const [labels] = useState(createServiceLabels)
  const [savedIds] = useState(() => new Set(services.map((s) => s.monitorId)))
  const { data, error, isFetching, refetch } = useData<Monitor[]>('/monitors')
  const monitors = canKeepData(error) ? data : undefined
  const byId = new Map(monitors?.map((m) => [m.id, m]))
  const ungrouped = t('未分组', 'Ungrouped')
  const additions = serviceAdditions(services, monitors ?? [], labels, ungrouped)
  const added = services.filter((s) => s.monitorId && !savedIds.has(s.monitorId)).length
  const incomplete = services.filter((s) => s.monitorId && (!s.name.trim() || !s.group.trim())).length
  function update(i: number, next: Services[number]) {
    onChange(services.map((s, j) => (i === j ? next : s)))
  }
  function selectMonitor(i: number, monitorId: string) {
    update(i, labels.select(services[i], byId.get(monitorId), ungrouped))
  }
  function move(i: number, by: number) {
    const list = services.slice()
    list.splice(i + by, 0, ...list.splice(i, 1))
    onChange(list)
  }
  return (
    <section className="stack gap-3 border-t pt-4">
      <div className="spread">
        <h3 className="row font-medium">
          <Layers size={16} />
          {t('公开服务', 'Public services')}
          <span className="text-xs font-normal text-muted-foreground tabular-nums">
            {services.length} / {statusServiceLimit}
          </span>
        </h3>
        {monitors?.length ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={additions.blocked}
            onClick={() => onChange([...services, { monitorId: '', name: '', group: '' }])}
          >
            <Plus />
            {t('添加服务', 'Add service')}
          </Button>
        ) : null}
      </div>
      {error ? (
        <div className="spread">
          <Failure error={error} />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            {t('重试', 'Try again')}
          </Button>
        </div>
      ) : !monitors ? (
        <Loading />
      ) : monitors.length ? (
        <ServiceActions additions={additions} onChange={onChange} />
      ) : (
        <p className="subtle rounded-md bg-muted p-3">
          {t(
            '还没有监控。你可以先保存页面，创建监控后再添加服务。',
            'No monitors yet. Save this page and add services after you create a monitor.',
          )}
        </p>
      )}
      {(added > 0 || incomplete > 0) && (
        <p className="text-xs leading-5 text-muted-foreground" aria-live="polite">
          {added > 0 && t(`本次新增 ${added} 项。 `, `${added} new. `)}
          {incomplete > 0 ? (
            <span className="text-[var(--warn)]">
              {t(
                `还有 ${incomplete} 项需要补全公开服务名或分组。`,
                `Complete the public name or group for ${incomplete} ${incomplete === 1 ? 'service' : 'services'}.`,
              )}
            </span>
          ) : (
            t('保存前请检查公开服务名和分组。', 'Review public names and groups before saving.')
          )}
        </p>
      )}
      <datalist id={groups}>
        {[...new Set(services.map((s) => s.group.trim()).filter(Boolean))].map((group) => (
          <option key={group} value={group} />
        ))}
      </datalist>
      {services.map((service, i) => {
        const missing = service.monitorId && monitors && !byId.has(service.monitorId)
        const warningId = `${groups}-missing-${i}`
        return (
          <div
            className="stack gap-3 rounded-lg border p-3"
            key={i}
            role="group"
            aria-label={t('公开服务', 'Public service') + ' ' + (i + 1)}
          >
            <div className="row items-end">
              <Field className="flex-1" label={t('内部监控', 'Private monitor') + ' ' + (i + 1)}>
                <select
                  required
                  className="control"
                  value={service.monitorId}
                  disabled={!monitors}
                  aria-describedby={missing ? warningId : undefined}
                  onChange={(e) => selectMonitor(i, e.target.value)}
                >
                  <option value="">{t('选择监控', 'Select a monitor')}</option>
                  {missing && (
                    <option value={service.monitorId}>{t('监控已删除', 'Deleted monitor')}</option>
                  )}
                  {monitors?.map((m) => (
                    <option
                      key={m.id}
                      value={m.id}
                      disabled={m.id !== service.monitorId && additions.selected.has(m.id)}
                    >
                      {m.name}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="row h-9 gap-0">
                {services.length > 1 && (
                  <>
                    <IconButton
                      label={t(`上移服务 ${i + 1}`, `Move service ${i + 1} up`)}
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                    >
                      <ArrowUp />
                    </IconButton>
                    <IconButton
                      label={t(`下移服务 ${i + 1}`, `Move service ${i + 1} down`)}
                      disabled={i === services.length - 1}
                      onClick={() => move(i, 1)}
                    >
                      <ArrowDown />
                    </IconButton>
                  </>
                )}
                <IconButton
                  label={t('移除服务', 'Remove service') + ' ' + (i + 1)}
                  onClick={() => onChange(services.filter((_, j) => i !== j))}
                >
                  <Trash2 />
                </IconButton>
              </div>
            </div>
            {missing && (
              <p id={warningId} className="text-xs text-destructive">
                {t(
                  '此服务已从公开页面隐藏，请更换监控或移除服务。',
                  'This service is hidden. Replace its monitor or remove the service.',
                )}
              </p>
            )}
            <div className="grid-fields gap-3">
              <Field label={t('公开服务名', 'Public service name')}>
                <Input
                  required
                  maxLength={statusLabelMaxLength}
                  pattern=".*\S.*"
                  value={service.name}
                  onChange={(e) => update(i, labels.edit(service, 'name', e.target.value))}
                />
              </Field>
              <Field label={t('公开分组', 'Public group')}>
                <Input
                  required
                  maxLength={statusLabelMaxLength}
                  pattern=".*\S.*"
                  list={groups}
                  value={service.group}
                  onChange={(e) => update(i, labels.edit(service, 'group', e.target.value))}
                />
              </Field>
            </div>
          </div>
        )
      })}
    </section>
  )
}

export function invalidWindow(notice: StatusNotice) {
  return notice.endsAt !== null && notice.endsAt <= notice.startsAt
}

export function NoticeFields({
  notices,
  onChange,
}: {
  notices: StatusNotice[]
  onChange: (notices: StatusNotice[]) => void
}) {
  const { t } = useI18n()
  const id = useId()
  function update(i: number, patch: Partial<StatusNotice>) {
    onChange(notices.map((n, j) => (i === j ? { ...n, ...patch } : n)))
  }
  return (
    <section className="stack gap-3 border-t pt-4">
      <div className="spread">
        <h3 className="row font-medium">
          <Megaphone size={16} />
          {t('公告', 'Announcements')}
        </h3>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={notices.length >= statusNoticeLimit}
          onClick={() =>
            onChange([
              ...notices,
              {
                kind: 'incident',
                title: '',
                body: '',
                startsAt: Math.floor(Date.now() / 60000) * 60000,
                endsAt: null,
              },
            ])
          }
        >
          <Plus />
          {t('添加公告', 'Add announcement')}
        </Button>
      </div>
      <p className="subtle">
        {t(
          '使用本地时间。未来时段会提前展示为计划。故障结束后，填写结束时间即可标为已解决。',
          'Use local time. Future events appear as scheduled. Add an end time to mark an incident as resolved.',
        )}
      </p>
      {notices.map((notice, i) => {
        const errorId = invalidWindow(notice) ? `${id}-end-${i}` : undefined
        return (
          <div
            className="stack gap-3 rounded-lg border p-3"
            key={i}
            role="group"
            aria-label={t('公告', 'Announcement') + ' ' + (i + 1)}
          >
            <div className="row items-end">
              <Field label={t('公告类型', 'Type')} className="flex-1">
                <select
                  className="control"
                  value={notice.kind}
                  onChange={(e) =>
                    update(i, { kind: e.target.value === 'maintenance' ? 'maintenance' : 'incident' })
                  }
                >
                  <option value="incident">{t('故障公告', 'Incident')}</option>
                  <option value="maintenance">{t('维护公告', 'Maintenance')}</option>
                </select>
              </Field>
              <IconButton
                label={t('移除公告', 'Remove announcement') + ' ' + (i + 1)}
                onClick={() => onChange(notices.filter((_, j) => i !== j))}
              >
                <Trash2 />
              </IconButton>
            </div>
            <Field label={t('公告标题', 'Announcement title')}>
              <Input
                required
                maxLength={statusLabelMaxLength}
                pattern=".*\S.*"
                value={notice.title}
                onChange={(e) => update(i, { title: e.target.value })}
              />
            </Field>
            <Field label={t('公告正文', 'Message')}>
              <textarea
                className="control"
                rows={3}
                maxLength={2000}
                value={notice.body}
                onChange={(e) => update(i, { body: e.target.value })}
              />
            </Field>
            <div className="grid-fields gap-3">
              <Field label={t('开始时间', 'Start time')}>
                <Input
                  required
                  type="datetime-local"
                  value={Number.isFinite(notice.startsAt) ? localDate(notice.startsAt) : ''}
                  onChange={(e) => update(i, { startsAt: Date.parse(e.target.value) })}
                />
              </Field>
              <Field
                label={
                  notice.kind === 'maintenance'
                    ? t('结束时间', 'End time')
                    : t('结束时间（可选）', 'End time (optional)')
                }
              >
                <Input
                  required={notice.kind === 'maintenance'}
                  type="datetime-local"
                  aria-invalid={!!errorId}
                  aria-describedby={errorId}
                  value={notice.endsAt === null ? '' : localDate(notice.endsAt)}
                  onChange={(e) =>
                    update(i, { endsAt: e.target.value ? Date.parse(e.target.value) : null })
                  }
                />
              </Field>
            </div>
            {errorId && (
              <p className="text-xs text-destructive" id={errorId} aria-live="polite">
                {t('结束时间必须晚于开始时间。', 'The end must be after the start.')}
              </p>
            )}
          </div>
        )
      })}
    </section>
  )
}
