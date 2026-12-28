import { Problem, type Templates } from '@pulse/sdk'
import { templateVariables, type TemplateVars } from '@pulse/types'

function interpolate(input: string, vars: TemplateVars) {
  const expression = /\{\{\s*([\w.]+)\s*\}\}/g
  if (/\{\{|\}\}/.test(input.replace(expression, ''))) throw new Problem(400, 'invalid_expression')
  return input.replace(expression, (_, key: string) => {
    const field = templateVariables.find((name) => name === key)
    if (!field) throw new Problem(400, 'unknown_variable')
    return vars[field] ?? ''
  })
}
const zhLabels = new Map([
  ['Critical', '严重'],
  ['Warning', '警告'],
  ['Info', '信息'],
  ['DOWN', '故障'],
  ['DEGRADED', '降级'],
  ['UP', '已恢复'],
  ['RESOLVED', '已手动解决'],
  ['Check timed out', '检测超时'],
  ['Check failed', '检测失败'],
  ['Service unavailable', '服务不可用'],
  ['Unexpected HTTP status', 'HTTP 状态码不符合预期'],
  ['HTTP request failed', 'HTTP 请求失败'],
  ['Required keyword missing', '未找到指定关键词'],
  ['JSON condition failed', 'JSON 条件不匹配'],
  ['Redirect blocked', '重定向被阻止'],
  ['Redirect limit reached', '重定向次数达到上限'],
  ['Certificate expires soon', '证书即将到期'],
  ['Certificate expired', '证书已过期'],
  ['Certificate unavailable', '无法获取证书'],
  ['Certificate hostname mismatch', '证书主机名不匹配'],
  ['Certificate not trusted', '证书不受信任'],
  ['TLS handshake or certificate verification failed', 'TLS 握手或证书验证失败'],
  ['TLS negotiation failed', 'TLS 协商失败'],
  ['Name resolution failed', '域名解析失败'],
  ['DNS temporarily unavailable', 'DNS 暂时不可用'],
  ['Unexpected DNS address', 'DNS 解析地址不符合预期'],
  ['TCP connection failed', 'TCP 连接失败'],
  ['WebSocket handshake failed', 'WebSocket 握手失败'],
  ['Connection refused', '连接被拒绝'],
  ['Connection reset', '连接被重置'],
  ['Network unreachable', '网络不可达'],
  ['Invalid address', '地址无效'],
  ['Destination not permitted', '目标地址未获许可'],
  ['Local destination not allowed', '不允许访问本地地址'],
  ['Reserved address blocked', '保留地址被阻止'],
  ['No address available', '没有可用地址'],
  ['Invalid request headers', '请求头无效'],
  ['Invalid request', '请求无效'],
  ['Response too large', '响应体过大'],
  ['Incomplete response', '响应不完整'],
  ['Unexpected protocol upgrade', '意外的协议升级'],
  ['No ICMP reply', '未收到 ICMP 响应'],
  ['ICMP probe unavailable', 'ICMP 探测不可用'],
  ['Heartbeat overdue', '心跳超时'],
  ['Agent offline', '服务器代理离线'],
  ['Resource missing', '监控资源未找到'],
  ['Step URL rejected', '后续步骤地址被拒绝'],
])

// Built-in probes report a successful check even when its duration triggers degradation.
const passedChecks = new Set([
  'HTTP check passed',
  'TCP connection established',
  'Name resolved',
  'Certificate valid',
  'WebSocket handshake complete',
  'ICMP echo received',
  'Heartbeat received',
])

function label(value: string, zh: boolean) {
  return zh ? (zhLabels.get(value) ?? value) : value
}

function reason(vars: TemplateVars, zh: boolean, degraded: boolean) {
  const details = vars.builtIn
  const raw = (details?.reason ?? vars.message)
    .replace(/\s+/gu, ' ')
    .replace(/\p{Surrogate}/gu, '�')
    .trim()
  const summary = label(raw, zh)
  if (raw === 'Unexpected HTTP status' && details?.code != null)
    return summary + ' (' + details.code + ')'
  if (raw === 'Certificate expires soon' && details?.certificateDays != null) {
    const days = details.certificateDays
    return zh ? `证书即将到期（剩余 ${days} 天）` : `Certificate expires soon (${days}d remaining)`
  }
  if (degraded) {
    const { latencyMs, responseThresholdMs: limit } = details ?? {}
    if (limit && latencyMs != null && latencyMs > limit)
      return zh
        ? `响应耗时 ${latencyMs} ms，超过阈值 ${limit} ms`
        : `Response time ${latencyMs} ms exceeded the ${limit} ms threshold`
    if (passedChecks.has(raw)) return zh ? '响应耗时超过阈值' : 'Response time exceeded the threshold'
  }
  if (!summary) return zh ? '未提供检测详情' : 'No check details available'
  // Leave room for the title and incident facts on byte-limited plain text channels.
  const chars = Array.from(summary)
  return chars.length > 256 ? chars.slice(0, 256).join('') + '…' : summary
}

function utc(value: string) {
  return value.replace(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d:\d\d)\.\d{3}Z$/, '$1 $2 UTC')
}

function builtIn(vars: TemplateVars) {
  const { builtIn: details, kind, failures: count } = vars
  const zh = details?.language === 'zh'
  const t = (cn: string, en: string) => (zh ? cn : en)
  const degraded = (details?.lastStatus ?? vars.status) === 'DEGRADED'
  const recovered = kind === 'recovery'
  const closed = recovered || kind === 'resolved'
  const state = degraded ? t('服务降级', 'Service degraded') : t('服务故障', 'Service down')
  function eventLabel() {
    if (recovered) return ['✅', t('服务已恢复', 'Service recovered')]
    if (kind === 'resolved')
      return [
        '📝',
        t('故障已手动解决，服务恢复情况未经确认', 'Incident manually resolved · Recovery not confirmed'),
      ]
    if (kind === 'escalation') return ['🚨', t('升级告警', 'Escalation')]
    if (kind === 'reminder') return ['🔔', t('持续提醒', 'Reminder')]
    return [degraded ? '⚠️' : '🔴', t('首次告警', 'Alert')]
  }
  const [emoji, event] = eventLabel()
  const duration = vars['incident.duration']
  const elapsed = zh ? duration.replace('h', ' 小时').replace('m', ' 分').replace('s', ' 秒') : duration
  const streak = t(
    `连续${degraded ? '降级' : '失败'} ${count} 次`,
    `${count} consecutive ${degraded ? 'degraded' : 'failed'} check${count === '1' ? '' : 's'}`,
  )
  const lines = [closed ? event : event + ' · ' + state]
  const addTime = (name: string, at: string) => lines.push(name + ' · ' + utc(at))
  if (details?.flapping) lines.push(t('服务频繁抖动', 'Service flapping'))
  if (!closed || details) {
    const heading = closed ? t('此前异常', 'Last issue') : t('异常原因', 'Reason')
    lines.push(heading + ' · ' + reason(vars, zh, degraded))
  }
  lines.push(t('持续 ', 'Duration ') + elapsed + ' · ' + streak)
  if (details?.firstFailureAt) {
    addTime(t('首次异常', 'First failure'), details.firstFailureAt)
    addTime(t('确认故障', 'Detected'), vars['incident.startedAt'])
  } else addTime(t('开始时间', 'Started'), vars['incident.startedAt'])
  if (closed && details?.endedAt)
    addTime(recovered ? t('恢复时间', 'Recovered') : t('解决时间', 'Resolved'), details.endedAt)
  lines.push(t('故障 ID', 'Incident') + ' · ' + vars['incident.id'])
  return {
    title: `${emoji} [${label(vars.severity, zh)}] ${vars['monitor.name']} · ${label(vars.status, zh)}`,
    body: lines.join('\n'),
    format: 'text' as const,
  }
}

export const render: Templates['render'] = (template, vars) => {
  const source = template
    ? {
        title: interpolate(template.title, vars),
        body: interpolate(template.body, vars),
        format: template.format,
      }
    : builtIn(vars)
  const title = source.title.replace(/[\r\n]+/g, ' ')
  const body = source.body
  if (!title.trim() && !body.trim()) throw new Problem(400, 'empty_notification')
  if (title.length > 2048 || body.length > 32000) throw new Problem(400, 'message_too_long')
  return { title, body, format: source.format }
}
