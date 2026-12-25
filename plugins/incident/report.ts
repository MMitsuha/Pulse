import { z } from 'zod'
import { requireValue, type Database, type Query } from '@pulse/sdk'
import type { DeliveryKind, DeliveryStatus, IncidentEntry, Status } from '@pulse/types'
import { load } from './store'

const limits = { samples: 200, deliveries: 200, notes: 100 }

interface SampleRow {
  at: number
  ok: number
  status: Status
  latency_ms: number
  attempts: number
  code: number | null
  certificate_days: number | null
  message: string
}

interface DeliveryRow {
  created_at: number
  channel_name: string
  kind: DeliveryKind
  status: DeliveryStatus
  attempts: number
  max_attempts: number
  sent_at: number | null
}

async function snapshot(q: Query, id: string) {
  const { incident } = requireValue(await load(q, id))
  const generatedAt = Date.now()
  const samples = await q.all<SampleRow>(
    `SELECT at,ok,status,latency_ms,attempts,code,certificate_days,message FROM monitor_results
     WHERE monitor_id=? AND at>=? AND at<? AND (ok=0 OR status='DEGRADED')
     ORDER BY at DESC,id DESC LIMIT ?`,
    [
      incident.monitorId,
      incident.firstFailureAt ?? incident.startedAt,
      incident.endedAt ?? generatedAt + 1,
      limits.samples + 1,
    ],
  )
  // A delivery can group several incidents. Never read the shared payload or provider errors.
  const deliveries = await q.all<DeliveryRow>(
    `SELECT d.created_at,d.channel_name,d.kind,d.status,d.attempts,d.max_attempts,d.sent_at
     FROM delivery_sources s JOIN deliveries d ON d.id=s.delivery_id
     WHERE s.incident_id=? ORDER BY d.created_at DESC,d.id DESC LIMIT ?`,
    [id, limits.deliveries + 1],
  )
  const notes = await q.all<Pick<IncidentEntry, 'at' | 'author' | 'detail'>>(
    `SELECT at,author,detail FROM incident_history WHERE incident_id=? AND kind='note'
     ORDER BY at DESC,id DESC LIMIT ?`,
    [id, limits.notes + 1],
  )
  return { incident, generatedAt, samples, deliveries, notes }
}

type Cell = string | number | null | undefined

// Only generated line breaks may introduce markup inside a table cell.
function cell(value: Cell) {
  return String(value ?? '—')
    .replace(/\r\n?|\p{Zl}|\p{Zp}/gu, '\n')
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, (c) => (c === '\n' ? c : ' '))
    .replace(/\b[a-z][\w+.-]{0,31}:\/\/\S+|\bwww\.\S+|\/api\/push\/\S+/gi, '…')
    .replace(/\bpulse_[\w-]{43}|\bbearer +\S+/gi, '…')
    .replace(
      /(?:\b[\w-]{0,32}(?:authorization|cookie|password|secret|token|api[-_]?key)|密码|密钥|令牌|口令)["']? *[:：=].*/gi,
      '…',
    )
    .replace(/[\\`*_[\](){}#!~$^]/g, '\\$&')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('|', '&#124;')
    .replaceAll('@', '&#64;')
    .replaceAll('\n', '<br>')
}

function table(headers: string[], rows: Cell[][]) {
  const line = (cells: Cell[]) => '| ' + cells.map(cell).join(' | ') + ' |'
  return [line(headers), line(headers.map(() => '---')), ...rows.map(line)].join('\n')
}

const time = (at: number | null) => (at === null ? '—' : new Date(at).toISOString())

export async function incidentReport(db: Database, id: string, query: URLSearchParams) {
  const lang = z.enum(['zh', 'en']).parse(query.get('lang') ?? 'zh')
  const t = (zh: string, en: string) => (lang === 'zh' ? zh : en)
  const {
    incident: i,
    generatedAt,
    samples,
    deliveries,
    notes,
  } = await db.tx((q) => snapshot(q, id), 'snapshot')
  const durationMs = Math.max(0, (i.endedAt ?? generatedAt) - (i.firstFailureAt ?? i.startedAt))
  const duration =
    Math.floor(durationMs / 3600000) +
    t(' 小时 ', 'h ') +
    (Math.floor(durationMs / 60000) % 60) +
    t(' 分 ', 'm ') +
    (durationMs % 60000) / 1000 +
    t(' 秒', 's')
  const status = {
    open: t('处理中', 'Open'),
    acknowledged: t('已确认', 'Acknowledged'),
    resolved: t('已解决', 'Resolved'),
  }
  const severity = {
    Critical: t('严重', 'Critical'),
    Warning: t('警告', 'Warning'),
    Info: t('信息', 'Info'),
  }
  const resolution = { manual: t('手动解决', 'Manual'), recovered: t('自动恢复', 'Recovered') }
  const kinds = {
    initial: t('首次告警', 'Initial'),
    reminder: t('重复提醒', 'Reminder'),
    escalation: t('升级通知', 'Escalation'),
    recovery: t('恢复通知', 'Recovery'),
    resolved: t('手动解决', 'Resolved'),
    test: t('测试发送', 'Test'),
    manual: t('手动重发', 'Resend'),
    fallback: t('备用渠道', 'Fallback'),
  }
  const states = {
    pending: t('待发送', 'Queued'),
    sending: t('发送中', 'Sending'),
    retry: t('等待重试', 'Retrying'),
    sent: t('已送达', 'Sent'),
    failed: t('失败', 'Failed'),
    cancelled: t('已取消', 'Cancelled'),
  }

  const truncated = {
    samples: samples.length > limits.samples,
    deliveries: deliveries.length > limits.deliveries,
    notes: notes.length > limits.notes,
  }
  const sections = [
    t('# 故障复盘报告', '# Incident report'),
    t('仅供内部使用。生成时间（UTC）', 'Internal use only. Generated (UTC)') + ' ' + time(generatedAt),
    table(
      [t('概览', 'Summary'), t('详情', 'Details')],
      [
        [t('监控', 'Monitor'), i.monitorName],
        [t('故障 ID', 'Incident ID'), i.id],
        [t('状态', 'Status'), status[i.status]],
        [t('等级', 'Severity'), severity[i.severity]],
        [t('首次异常', 'First failure'), time(i.firstFailureAt ?? i.startedAt)],
        [t('开始时间', 'Started'), time(i.startedAt)],
        [t('首次送达', 'First notified'), i.notifiedAt ? time(i.notifiedAt) : '—'],
        [t('结束时间', 'Ended'), i.endedAt === null ? t('尚未结束', 'Ongoing') : time(i.endedAt)],
        [t('持续时间', 'Duration'), duration],
        [t('确认时间', 'Acknowledged at'), time(i.acknowledgedAt)],
        [t('确认人', 'Acknowledged by'), i.acknowledgedBy],
        [t('解决方式', 'Resolution'), i.resolution && resolution[i.resolution]],
        [t('解决人', 'Resolved by'), i.resolvedBy],
        [t('最后异常状态', 'Last abnormal state'), i.lastStatus],
        [t('连续异常次数', 'Consecutive abnormal checks'), i.failures],
        [t('最后异常消息', 'Last abnormal message'), i.message],
      ],
    ),
  ]
  function section<T>(
    key: keyof typeof limits,
    title: string,
    headers: string[],
    rows: T[],
    format: (row: T) => Cell[],
  ) {
    const limit = limits[key]
    sections.push('## ' + title)
    if (truncated[key])
      sections.push(
        t('记录已截断，仅列出最近 ' + limit + ' 条。', 'Records truncated to the latest ' + limit + '.'),
      )
    sections.push(
      rows.length
        ? table(headers, rows.slice(0, limit).reverse().map(format))
        : t('暂无记录。', 'No records.'),
    )
  }
  section(
    'samples',
    t('失败与性能下降采样', 'Failed and degraded checks'),
    [
      t('时间', 'Time'),
      t('结果', 'Result'),
      t('服务状态', 'State'),
      t('耗时 (ms)', 'Latency (ms)'),
      t('尝试次数', 'Attempts'),
      t('状态码', 'Code'),
      t('证书剩余天数', 'Certificate days left'),
      t('消息', 'Message'),
    ],
    samples,
    (s) => [
      time(s.at),
      s.ok ? t('性能下降', 'Degraded') : t('失败', 'Failed'),
      s.status,
      s.latency_ms,
      s.attempts,
      s.code,
      s.certificate_days,
      s.message,
    ],
  )
  sections.push(
    t(
      '仅包含故障期间仍保留的异常采样。',
      'Only retained abnormal checks during this incident are included.',
    ),
  )
  section(
    'deliveries',
    t('通知投递记录', 'Notification deliveries'),
    [
      t('创建时间', 'Created'),
      t('渠道', 'Channel'),
      t('类型', 'Type'),
      t('状态', 'Status'),
      t('尝试次数 / 上限', 'Attempts / limit'),
      t('送达时间', 'Sent at'),
    ],
    deliveries,
    (d) => [
      time(d.created_at),
      d.channel_name,
      kinds[d.kind],
      states[d.status],
      d.attempts + ' / ' + d.max_attempts,
      time(d.sent_at),
    ],
  )
  section(
    'notes',
    t('内部备注', 'Internal notes'),
    [t('时间', 'Time'), t('作者', 'Author'), t('备注', 'Note')],
    notes,
    (n) => [time(n.at), n.author, n.detail],
  )
  return { generatedAt, durationMs, truncated, markdown: sections.join('\n\n') + '\n' }
}
