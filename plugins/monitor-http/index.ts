import { defineMonitor, Problem, type Field } from '@pulse/sdk'
import { networkCheck, validator } from '../monitor-common/probe'
import { matchesCondition, parseCondition } from './condition'
import { endpoint, requestHeaders, urlField } from '../monitor-common/options'

const methods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
const fields: Field[] = [
  urlField(),
  {
    key: 'method',
    advanced: true,
    type: 'select',
    required: true,
    default: 'GET',
    options: methods.map((value) => ({ value, label: { en: value, zh: value } })),
    label: { en: 'Method', zh: '请求方法' },
    description: { en: 'HEAD only checks headers.', zh: 'HEAD 只检查响应头。' },
  },
  {
    key: 'headers',
    advanced: true,
    type: 'json',
    secret: true,
    label: { en: 'Request headers', zh: '自定义请求头' },
    description: {
      en: 'JSON object with string values.',
      zh: 'JSON 对象，值为字符串。',
    },
  },
  {
    key: 'body',
    advanced: true,
    type: 'textarea',
    secret: true,
    label: { en: 'Request body', zh: '请求体' },
    description: {
      en: 'Optional UTF-8 text up to 64 KiB. Unavailable for GET and HEAD.',
      zh: '可选的 UTF-8 文本，最多 64 KiB。GET 和 HEAD 不支持请求体。',
    },
  },
  {
    key: 'statusCodes',
    advanced: true,
    type: 'text',
    default: '200-299',
    label: { en: 'Accepted status codes', zh: '预期状态码' },
    description: {
      en: 'Example: 200-204,304',
      zh: '例如 200-204,304',
    },
  },
  {
    key: 'keyword',
    advanced: true,
    type: 'text',
    secret: true,
    label: { en: 'Required keyword', zh: '必含关键词' },
    description: {
      en: 'Case-sensitive',
      zh: '区分大小写',
    },
  },
  {
    key: 'jsonCondition',
    advanced: true,
    type: 'json',
    secret: true,
    label: { en: 'JSON condition', zh: 'JSON 条件' },
    placeholder: '{"path":"services.0.ready","op":"eq","value":true}',
    description: {
      en: 'Use a dot path and eq, ne, exists, contains, gt, gte, lt or lte. Omit value for exists.',
      zh: '用点分隔路径，支持 eq、ne、exists、contains、gt、gte、lt、lte。exists 无需 value。',
    },
  },
]

function acceptedCodes(value: unknown) {
  if (typeof value !== 'string' || value.length > 256)
    throw new Problem(400, 'invalid_field', 'statusCodes')
  return value
    .split(',')
    .map((part) => {
      const range = part.trim()
      const match = /^([1-5]\d\d)(?:-([1-5]\d\d))?$/.exec(range)
      if (!match || (match[2] && match[1] > match[2]))
        throw new Problem(400, 'invalid_field', 'statusCodes')
      return range
    })
    .join(',')
}

const validate = validator(fields, (values) => {
  const method = String(values.method)
  const body = values.body as string | undefined
  const keyword = values.keyword as string | undefined
  if (body && (Buffer.byteLength(body) > 65_536 || method === 'GET' || method === 'HEAD')) {
    throw new Problem(400, 'invalid_field', 'body')
  }
  if (method === 'HEAD' && (keyword || values.jsonCondition))
    throw new Problem(400, 'invalid_monitor_config')
  const jsonCondition = parseCondition(values.jsonCondition)
  return {
    url: endpoint(values.url),
    method,
    statusCodes: acceptedCodes(values.statusCodes),
    headers: requestHeaders(values.headers),
    ...(body && { body }),
    ...(keyword && { keyword }),
    ...(jsonCondition && { jsonCondition }),
  }
})

export const httpPlugin = defineMonitor({
  id: 'http',
  name: 'HTTP / HTTPS',
  fields,
  validate,
  check: networkCheck(validate, 'HTTP request failed', async ({ config, network, signal }) => {
    const { url, method, headers, body, keyword, jsonCondition, statusCodes } = config
    const response = await network.request(url, { method, headers, body, signal, maxBytes: 1024 * 1024 })
    const code = response.status
    const accepted = statusCodes.split(',').some((range) => {
      const [start, end = start] = range.split('-').map(Number)
      return code >= start && code <= end
    })
    if (!accepted) return { ok: false, code, message: 'Unexpected HTTP status' }
    if (keyword && !response.body.includes(keyword))
      return { ok: false, code, message: 'Required keyword missing' }
    if (jsonCondition && !matchesCondition(response.body, jsonCondition))
      return { ok: false, code, message: 'JSON condition failed' }
    return { ok: true, code, message: 'HTTP check passed' }
  }),
})
