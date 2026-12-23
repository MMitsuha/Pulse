import { AlertCircle, CheckCircle2, CircleDashed, CirclePause } from 'lucide-react'
import type { PluginInfo, PluginKind } from '@pulse/types'
import { useI18n } from '../../lib/i18n'

const names: Record<string, string> = {
  providers: '提供方注册表',
  auth: '身份验证',
  vault: '凭据保险库',
  identity: '用户与访问权限',
  'plugin-manager': '插件管理器',
  system: '系统状态',
  network: '出站网络策略',
  events: '事件日志',
  statistics: '指标统计',
  retention: '数据保留',
  monitors: '监控管理',
  scheduler: '监控调度器',
  'status-page': '公开状态页',
  'availability-report': '可用率报告',
  'monitor-heartbeat': '推送与心跳',
  'notifier-email': '电子邮件 (SMTP)',
  incident: '故障管理',
  outbox: '待投递消息',
  channels: '通知渠道',
  templates: '通知模板',
  policies: '规则与通知策略',
  alert: '告警引擎',
  dispatcher: '通知投递',
  backup: '配置加密备份',
  web: 'Web 控制台',
}

export function usePluginLabels() {
  const { t, lang } = useI18n()
  const kinds: Record<PluginKind, string> = {
    service: t('服务', 'Service'),
    infrastructure: t('基础设施', 'Infrastructure'),
    monitor: t('监控', 'Monitor'),
    notifier: t('通知', 'Notifier'),
    web: t('界面', 'Web'),
  }
  const states: Record<string, string> = {
    ACTIVE: t('运行中', 'Active'),
    DISABLED: t('已停用', 'Disabled'),
    FAILED: t('失败', 'Failed'),
    PENDING: t('等待依赖', 'Waiting for dependencies'),
    LOADING: t('加载中', 'Loading'),
    UPDATING: t('更新中', 'Updating'),
    VALIDATING: t('验证中', 'Validating'),
    UNLOADING: t('卸载中', 'Unloading'),
    DISPOSED: t('已卸载', 'Disposed'),
    'Activation failed': t('激活失败', 'Activation failed'),
    'Execution error': t('运行错误', 'Execution error'),
    'Rollback failed': t('回滚失败', 'Rollback failed'),
  }
  return {
    kinds,
    state: (value: string) => (Object.hasOwn(states, value) ? states[value] : value),
    name: (plugin: PluginInfo) =>
      plugin.navigation?.label[lang] ??
      (lang === 'zh' && Object.hasOwn(names, plugin.id) ? names[plugin.id] : plugin.name),
  }
}

export function RuntimeState({ plugin }: { plugin: PluginInfo }) {
  const { state } = usePluginLabels()
  const [Icon, style] = !plugin.enabled
    ? [CirclePause, 'bg-muted text-muted-foreground']
    : plugin.state === 'ACTIVE'
      ? [CheckCircle2, 'bg-[var(--success-bg)] text-[var(--success)]']
      : plugin.state === 'FAILED'
        ? [AlertCircle, 'bg-[var(--danger-bg)] text-destructive']
        : [CircleDashed, 'bg-[var(--warn-bg)] text-[var(--warn)]']
  return (
    <span className={'chip max-w-full border-transparent py-1 ' + style}>
      <Icon size={13} />
      {state(plugin.state)}
    </span>
  )
}

export function PluginDetails({ plugin }: { plugin: PluginInfo }) {
  const { t, time } = useI18n()
  const { state, kinds } = usePluginLabels()
  return (
    <div className="stack">
      <div className="spread">
        <div className="row min-w-0 flex-wrap">
          <span className="chip">{kinds[plugin.kind]}</span>
          <code className="text-xs">
            {plugin.id} · v{plugin.version}
          </code>
        </div>
        <RuntimeState plugin={plugin} />
      </div>
      <div>
        <h3 className="mb-2 font-medium">{t('依赖服务', 'Dependencies')}</h3>
        <div className="row flex-wrap">
          {plugin.inject.length ? (
            plugin.inject.map((dep) => (
              <code key={dep} className="chip">
                {dep}
              </code>
            ))
          ) : (
            <p className="subtle">{t('无依赖', 'None')}</p>
          )}
        </div>
      </div>
      <div>
        <h3 className="mb-2 font-medium">{t('运行日志', 'Runtime log')}</h3>
        {plugin.logs.length ? (
          <ol className="max-h-80 divide-y overflow-y-auto rounded-lg border bg-sidebar px-3 text-[13px]">
            {plugin.logs.map((entry, i) => (
              <li key={i} className="spread gap-y-1 py-2.5">
                <time className="shrink-0 text-xs text-muted-foreground">{time(entry.at)}</time>
                <span className="font-medium [overflow-wrap:anywhere]">{state(entry.message)}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="subtle">{t('当前进程暂无日志。', 'No entries in this process yet.')}</p>
        )}
      </div>
    </div>
  )
}
