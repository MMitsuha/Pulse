const descriptions: Record<string, string> = {
  'Channel disabled or missing': '渠道已停用或被移除',
  'Notification plugin unavailable': '通知插件不可用',
  'Delivery failed': '消息投递失败',
  'No longer active': '对应的告警已失效或被确认',
  'Notification request failed': '渠道请求失败',
  'Notification rejected by provider': '渠道拒绝了消息',
  'Notification network request failed': '网络请求失败，请核对地址、网络策略和证书',
  'Invalid response from notification provider': '渠道返回了无法识别的响应',
  'Notification timed out': '通知超时',
  'Notification cancelled': '通知已取消',
  'Invalid idempotency key': '幂等键无效',
  'Empty notification': '消息内容为空',
  'Invalid notification message': '消息格式无效',
  'Message exceeds the request size limit': '消息超出请求大小限制',
  'SMTP connection or delivery failed': 'SMTP 连接或投递失败',
  'SMTP message rejected': 'SMTP 服务器拒收消息',
  'SMTP recipient rejected': 'SMTP 服务器拒绝收件人',
  'SMTP authentication failed': 'SMTP 认证失败',
  'SMTP timed out': 'SMTP 请求超时',
  'SMTP cancelled': 'SMTP 请求已取消',
  'SMTP TLS negotiation or certificate verification failed': 'SMTP TLS 协商或证书校验失败',
  'Invalid resolved SMTP address': 'SMTP 服务器解析地址无效',
}
export function deliveryReason(text: string, locale: 'en' | 'zh') {
  if (locale === 'en') return text
  const reason = text.replace(/ \([^()]*\)$/, '')
  if (descriptions[reason]) return descriptions[reason] + text.slice(reason.length)
  const size = text.match(/^Message exceeds the limit of (\d+) (bytes|characters)$/)
  return size ? '消息超过 ' + size[1] + (size[2] === 'bytes' ? ' 字节' : ' 字符') + '的限制' : text
}
