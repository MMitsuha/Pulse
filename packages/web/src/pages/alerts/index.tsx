import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation } from '@tanstack/react-query'
import {
  ArrowRight,
  Bell,
  ChevronRight,
  CircleCheck,
  PauseCircle,
  Pencil,
  Plus,
  Route,
  Trash2,
} from 'lucide-react'
import type { NotificationPolicy as Policy, AlertRule, NotificationChannel } from '@pulse/types'
import { canKeepData, useData, request, invalidate, useUser } from '../../lib/api'
import { useI18n } from '../../lib/i18n'
import { Empty, Heading, PageTabs, Loading, Failure, IconButton } from '../../components/common'
import { Button } from '../../components/ui/button'
import { DeleteItem } from '../../components/confirm'
import { statusInfo } from '../../components/monitor-status'
import { PolicyEditor } from './policy-editor'
import { RuleEditor } from './rule-editor'

export function Alerts() {
  const { t, lang } = useI18n()
  const write = useUser().role !== 'viewer'
  const [tab, setTab] = useState('rules')
  const [editingRule, setRule] = useState<AlertRule | null>()
  const [editingPolicy, setPolicy] = useState<Policy | null>()
  const [remove, setRemove] = useState<{ path: string; name: string }>()
  const rules = useData<AlertRule[]>('/rules')
  const policies = useData<Policy[]>('/policies')
  const channels = useData<NotificationChannel[]>('/channels')
  const enabled = useMutation({
    mutationFn: (item: AlertRule) =>
      request('/rules/' + item.id, 'PUT', { ...item, enabled: !item.enabled }),
    onSuccess: () => invalidate('/rules'),
  })
  const error = rules.error ?? policies.error ?? channels.error
  if (!rules.data || !policies.data || !channels.data || !canKeepData(error))
    return error ? <Failure error={error} /> : <Loading />
  const hasPolicy = policies.data.length > 0,
    hasChannel = channels.data.length > 0
  const empty = tab === 'rules' ? !rules.data.length : !policies.data.length
  const isRule = tab === 'rules'
  const channelsFor = (ids: string[]) =>
    ids
      .map((id) => channels.data?.find((c) => c.id === id)?.name ?? t('不可用', 'Unavailable'))
      .join(' · ')
  return (
    <>
      <Heading title={t('告警', 'Alerts')}>
        {write &&
          (isRule && hasPolicy ? (
            <Button onClick={() => setRule(null)}>
              <Plus />
              {t('新建规则', 'New rule')}
            </Button>
          ) : hasChannel ? (
            <Button onClick={() => setPolicy(null)}>
              <Plus />
              {t('新建策略', 'New policy')}
            </Button>
          ) : null)}
      </Heading>
      <PageTabs
        value={tab}
        onChange={setTab}
        items={[
          ['rules', t('告警规则', 'Alert rules') + ' ' + rules.data.length],
          ['policies', t('通知策略', 'Notification policies') + ' ' + policies.data.length],
        ]}
      />
      <Failure error={error ?? enabled.error} />
      {empty ? (
        <section className="panel">
          <Empty
            icon={isRule ? <Bell /> : <Route />}
            title={
              !hasChannel
                ? t('先添加通知渠道', 'Connect a notification channel')
                : !hasPolicy
                  ? t('建立第一条通知策略', 'Set up a notification policy')
                  : t('尚未创建匹配规则', 'No alert rules yet')
            }
          >
            {!hasChannel && (
              <Button asChild variant="outline">
                <Link to="/notifications">
                  {t('前往通知', 'Go to notifications')}
                  <ArrowRight />
                </Link>
              </Button>
            )}
          </Empty>
        </section>
      ) : isRule ? (
        <div className="stack">
          {rules.data.map((item) => {
            const policy = policies.data?.find((p) => p.id === item.policyId)
            return (
              <section key={item.id} className="panel stack p-5">
                <div className="spread">
                  <div className="row flex-wrap gap-3">
                    <h2 className="title break-all">{item.name}</h2>
                    <span
                      style={{ color: item.enabled ? 'var(--success)' : 'var(--muted-foreground)' }}
                      className="row gap-1.5 text-xs"
                    >
                      {item.enabled ? <CircleCheck size={14} /> : <PauseCircle size={14} />}
                      {item.enabled ? t('已启用', 'Enabled') : t('已停用', 'Disabled')}
                    </span>
                  </div>
                  {write && (
                    <div className="row gap-1">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={enabled.isPending}
                        onClick={() => enabled.mutate(item)}
                      >
                        {item.enabled ? t('停用', 'Disable') : t('启用', 'Enable')}
                      </Button>
                      <IconButton label={t('编辑规则', 'Edit rule')} onClick={() => setRule(item)}>
                        <Pencil />
                      </IconButton>
                      <IconButton
                        label={t('删除规则', 'Delete rule')}
                        onClick={() => setRemove({ name: item.name, path: '/rules/' + item.id })}
                      >
                        <Trash2 />
                      </IconButton>
                    </div>
                  )}
                </div>
                <div className="grid items-center gap-3 rounded-lg bg-muted p-4 sm:grid-cols-[1fr_auto_1fr_auto_1fr]">
                  <div className="min-w-0">
                    <p className="eyebrow">{t('匹配服务', 'Match')}</p>
                    <p className="mt-1 break-words">
                      {item.tags.length
                        ? item.tags.map((tag) => '#' + tag).join(' ')
                        : item.monitorIds.length
                          ? item.monitorIds.length + t(' 个监控', ' monitors')
                          : t('全局', 'Global')}
                    </p>
                    <p className="subtle">
                      {item.severities
                        .map(
                          (s) =>
                            ({
                              Critical: t('严重', 'Critical'),
                              Warning: t('警告', 'Warning'),
                              Info: t('信息', 'Info'),
                            })[s],
                        )
                        .join(' · ')}
                    </p>
                  </div>
                  <ChevronRight className="rotate-90 text-muted-foreground sm:rotate-0" size={16} />
                  <div>
                    <p className="eyebrow">{t('触发条件', 'Trigger')}</p>
                    <p className="mt-1">
                      {item.statuses.map((s) => statusInfo[s][lang]).join(' / ')} × {item.minFailures}
                    </p>
                    <p className="subtle">
                      {item.delaySec
                        ? t('等待 ' + item.delaySec + ' 秒', 'Wait ' + item.delaySec + ' s')
                        : t('无额外等待', 'No extra delay')}
                    </p>
                  </div>
                  <ChevronRight className="rotate-90 text-muted-foreground sm:rotate-0" size={16} />
                  <div className="min-w-0">
                    <p className="eyebrow">{t('通知策略', 'Policy')}</p>
                    <p className="mt-1 truncate">{policy?.name}</p>
                    <p className="subtle truncate">{channelsFor(policy?.channelIds ?? [])}</p>
                  </div>
                </div>
              </section>
            )
          })}
        </div>
      ) : (
        <div className="stack">
          {policies.data.map((item) => (
            <section key={item.id} className="panel stack p-5">
              <div className="spread">
                <h2 className="title break-all">{item.name}</h2>
                {write && (
                  <div className="row">
                    <IconButton label={t('编辑策略', 'Edit policy')} onClick={() => setPolicy(item)}>
                      <Pencil />
                    </IconButton>
                    <IconButton
                      label={t('删除策略', 'Delete policy')}
                      onClick={() => setRemove({ name: item.name, path: '/policies/' + item.id })}
                    >
                      <Trash2 />
                    </IconButton>
                  </div>
                )}
              </div>
              <div className="row flex-wrap text-[13px]">
                <span className="flex items-center gap-2 break-words">
                  <Bell size={15} />
                  {channelsFor(item.channelIds)}
                </span>
                {item.escalations.map((step) => (
                  <span key={step.afterSec} className="row">
                    <ArrowRight size={14} />
                    <span className="subtle">+{step.afterSec}s</span>
                    {channelsFor(step.channelIds)}
                  </span>
                ))}
              </div>
              <div className="row flex-wrap">
                {item.recovery && <span className="chip">{t('发送恢复通知', 'Recovery')}</span>}
                <span className="chip">
                  {t('最多 ' + item.maxAttempts + ' 次尝试', item.maxAttempts + ' attempts')}
                </span>
                {!!item.repeatSec && (
                  <span className="chip">
                    {t('重复', 'Repeat')} {item.repeatSec}s
                  </span>
                )}
                {!!item.groupSec && (
                  <span className="chip">
                    {t('聚合', 'Group')} {item.groupSec}s
                  </span>
                )}
                {!!item.quiet && (
                  <span className="chip">
                    {t('静默', 'Quiet')} {item.quiet.start}–{item.quiet.end}
                  </span>
                )}
              </div>
            </section>
          ))}
        </div>
      )}
      {editingPolicy !== undefined && (
        <PolicyEditor
          item={editingPolicy ?? undefined}
          channels={channels.data}
          close={() => {
            setPolicy(undefined)
            setTab('policies')
          }}
        />
      )}
      {editingRule !== undefined && (
        <RuleEditor
          item={editingRule ?? undefined}
          policies={policies.data}
          close={() => setRule(undefined)}
        />
      )}
      {remove && <DeleteItem {...remove} onClose={() => setRemove(undefined)} />}
    </>
  )
}
