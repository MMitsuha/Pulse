import { CircleCheck, PauseCircle, TriangleAlert, Clock3, CircleX, Wrench } from 'lucide-react'
import type { Status, Monitor, Severity } from '@pulse/types'
import { useI18n } from '../lib/i18n'

export const statusInfo = {
  UP: {
    zh: '正常',
    en: 'Up',
    icon: CircleCheck,
    color: 'var(--success)',
    bg: 'var(--success-bg)',
    bar: '#25b88a',
  },
  DOWN: {
    zh: '故障',
    en: 'Down',
    icon: CircleX,
    color: 'var(--danger)',
    bg: 'var(--danger-bg)',
    bar: '#e45165',
  },
  DEGRADED: {
    zh: '性能下降',
    en: 'Degraded',
    icon: TriangleAlert,
    color: 'var(--warn)',
    bg: 'var(--warn-bg)',
    bar: '#e9a32d',
  },
  PAUSED: {
    zh: '已暂停',
    en: 'Paused',
    icon: PauseCircle,
    color: 'var(--muted-foreground)',
    bg: 'var(--muted)',
    bar: '#979ba8',
  },
  PENDING: {
    zh: '等待检测',
    en: 'Pending',
    icon: Clock3,
    color: 'var(--muted-foreground)',
    bg: 'var(--muted)',
    bar: '#a2a6b0',
  },
  MAINTENANCE: {
    zh: '维护中',
    en: 'Maintenance',
    icon: Wrench,
    color: 'var(--chart)',
    bg: 'var(--tint)',
    bar: '#847add',
  },
}
export function State({
  status,
  failures = 0,
  threshold,
}: {
  status: Status
  failures?: number
  threshold?: number
}) {
  const { lang, t } = useI18n()
  const checking = status === 'PENDING' && failures > 0 && threshold
  const { icon: Icon, bg, color, ...info } = statusInfo[status]
  const badge = (
    <span
      className="inline-flex w-fit shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium whitespace-nowrap"
      style={{ color, background: bg }}
    >
      <Icon size={13} />
      {checking ? t('待确认', 'Confirming') + ' ' + failures + '/' + threshold : info[lang]}
    </span>
  )
  if (!threshold || !failures || (status !== 'UP' && status !== 'DEGRADED')) return badge
  return (
    <span className="inline-flex shrink-0 flex-col items-start gap-1">
      {badge}
      <span className="text-xs whitespace-nowrap text-[var(--warn)]">
        {t('失败 ', 'Failed ') + failures + '/' + threshold}
      </span>
    </span>
  )
}
export function Level({ level }: { level: Severity }) {
  const { t } = useI18n()
  return (
    <span
      className="chip"
      style={{
        color:
          level === 'Critical' ? 'var(--danger)' : level === 'Warning' ? 'var(--warn)' : 'var(--chart)',
      }}
    >
      {
        { Critical: t('严重', 'Critical'), Warning: t('警告', 'Warning'), Info: t('信息', 'Info') }[
          level
        ]
      }
    </span>
  )
}
export function Strip({ recent }: { recent: Monitor['recent'] }) {
  const { time, t, lang } = useI18n()
  const failed = recent.filter((r) => !r.ok).length
  const summary = recent.length
    ? t(
        '最近 ' + recent.length + ' 次检测，失败 ' + failed + ' 次',
        failed + ' failed in the last ' + recent.length + (recent.length === 1 ? ' check' : ' checks'),
      )
    : t('尚无采样', 'No samples')
  return (
    <div
      className="flex h-[22px] min-w-[115px] shrink-0 gap-[2px]"
      role="img"
      aria-label={summary}
      title={summary}
    >
      {Array.from({ length: 36 }, (_, i) => {
        const r = recent[i - 36 + recent.length]
        const status = r ? statusInfo[r.ok ? r.status : 'DOWN'] : null
        return (
          <div
            key={i}
            title={status ? time(r.at) + ' · ' + status[lang] : undefined}
            className="min-w-0 flex-1 rounded-[1.5px]"
            style={{ background: status?.bar ?? 'var(--border)' }}
          />
        )
      })}
    </div>
  )
}
export function messages(value: string | null, lang: 'zh' | 'en') {
  if (!value) return '—'
  if (lang === 'en') return value
  return (
    (
      {
        'HTTP check passed': 'HTTP 检测通过',
        'HTTP request failed': 'HTTP 请求失败',
        'Local destination not allowed': '内网地址未获准访问',
        'Destination not permitted': '目标被出站策略拦截',
        'Reserved address blocked': '目标指向保留地址',
        'Connection refused': '连接被拒绝',
        'Connection reset': '连接被重置',
        'Network unreachable': '网络不可达',
        'DNS temporarily unavailable': 'DNS 暂时不可用',
        'Certificate hostname mismatch': '证书域名不匹配',
        'Certificate not trusted': '证书不受信任',
        'TLS negotiation failed': 'TLS 协商失败',
        'No address available': '域名没有可用地址',
        'Response too large': '响应超过大小限制',
        'Incomplete response': '响应中断',
        'Invalid request headers': '请求头无效',
        'Invalid request': '请求无效',
        'Invalid address': '地址无效',
        'Unexpected protocol upgrade': '意外的协议升级',
        'Unexpected HTTP status': 'HTTP 状态码不符合预期',
        'Required keyword missing': '未找到指定关键词',
        'JSON condition failed': 'JSON 条件不满足',
        'ICMP echo received': '收到 ICMP 回复',
        'ICMP probe unavailable': '无法运行 Ping 程序',
        'ICMP check failed': 'Ping 检测失败',
        'No ICMP reply': '未收到 ICMP 回复',
        'Redirect blocked': '已拦截未授权重定向',
        'Redirect limit reached': '已达到重定向上限',
        'TCP connection established': 'TCP 连接成功',
        'TCP connection failed': 'TCP 连接失败',
        'Name resolution failed': '域名解析失败',
        'Name resolved': '域名解析成功',
        'Unexpected DNS address': '解析地址不符合预期',
        'Check timed out': '检查超时',
        'Check failed': '检查失败',
        'Certificate expires soon': '证书即将过期',
        'Certificate valid': '证书有效',
        'Certificate expired': '证书已过期',
        'Certificate unavailable': '证书不可用',
        'TLS handshake or certificate verification failed': 'TLS 握手或证书校验失败',
        'Heartbeat overdue': '心跳超时',
        'Heartbeat received': '已收到心跳',
        'Configuration unavailable': '无法读取监控配置，请重新保存',
        'Provider unavailable': '插件不可用',
        'WebSocket handshake failed': 'WebSocket 握手失败',
        'WebSocket handshake complete': 'WebSocket 已连接',
        'Agent offline': '服务器代理离线',
        'Agent online': '服务器代理在线',
        'Resource missing': '监控资源未找到',
        'Step URL rejected': '后续步骤地址被拒绝',
      } as Record<string, string>
    )[value] ?? value
  )
}
