import { parseJourney, runJourney } from './journey'
import { defineMonitor, Problem, type Field } from '@pulse/sdk'
import { networkCheck, validator } from '../monitor-common/probe'
import { matchesCondition, parseCondition } from './condition'
import { endpoint, requestHeaders, urlField } from '../monitor-common/options'

const methods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']
const fields: Field[] = [
  urlField(),
  {
    key: 'maxRedirects',
    type: 'number',
    integer: true,
    min: 0,
    max: 10,
    default: 0,
    advanced: true,
    label: { zh: '重定向上限', en: 'Redirect limit' },
    description: {
      zh: 'GET 和 HEAD 可选，0 表示不跟随。',
      en: 'Optional for GET and HEAD. Zero disables redirects.',
    },
  },
  {
    key: 'redirectOrigin',
    type: 'text',
    secret: true,
    redirectTarget: true,
    advanced: true,
    label: { zh: '额外允许的 HTTPS 来源', en: 'Additional HTTPS origin' },
    placeholder: 'https://login.example.com',
    description: {
      zh: '默认仅同源。可指定一个 HTTPS 来源，跨来源时不转发自定义请求头。',
      en: 'Same origin by default. Custom headers are removed when crossing to the configured origin.',
    },
  },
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
  {
    key: 'journey',
    type: 'json',
    secret: true,
    advanced: true,
    label: { zh: '组合断言与后续步骤', en: 'Assertions and steps' },
    placeholder:
      '{"assertions":{"all":[{"header":"content-type","contains":"json"}]},"steps":[{"path":"/ready"}]}',
    description: {
      zh: '同源 GET，最多 9 个后续步骤。支持 all / any、响应头、大小、JSON 和 Schema。',
      en: 'Up to 9 same-origin GET steps. Use all / any, headers, size, JSON and schema.',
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
  if (values.maxRedirects && !['GET', 'HEAD'].includes(method))
    throw new Problem(400, 'invalid_field', 'maxRedirects')
  let redirectOrigin: string | undefined
  if (values.redirectOrigin) {
    const dest = new URL(endpoint(values.redirectOrigin))
    if (!values.maxRedirects || dest.protocol !== 'https:' || dest.href !== dest.origin + '/')
      throw new Problem(400, 'invalid_field', 'redirectOrigin')
    redirectOrigin = dest.origin
  }
  const journey = parseJourney(values.journey)
  if (journey && (method === 'HEAD' || redirectOrigin))
    throw new Problem(400, 'invalid_field', 'journey')
  const jsonCondition = parseCondition(values.jsonCondition)
  return {
    url: endpoint(values.url),
    ...(redirectOrigin ? { redirectOrigin } : {}),
    ...(values.maxRedirects ? { maxRedirects: Number(values.maxRedirects) } : {}),
    method,
    statusCodes: acceptedCodes(values.statusCodes),
    headers: requestHeaders(values.headers),
    ...(body && { body }),
    ...(keyword && { keyword }),
    ...(journey && { journey }),
    ...(jsonCondition && { jsonCondition }),
  }
})

export const httpPlugin = defineMonitor({
  id: 'http',
  name: 'HTTP / HTTPS',
  fields,
  validate,
  check: networkCheck(validate, 'HTTP request failed', async ({ config, network, signal, trace }) => {
    const { url, method, headers, body, keyword, jsonCondition, statusCodes } = config
    const origin = new URL(url).origin
    let options = { method, headers, body, signal, maxBytes: 1024 * 1024 }
    let current = url
    async function request(url: string, step: number, hop = 0) {
      const phase: import('@pulse/types').HttpPhase = {
        step,
        hop,
        dnsMs: 0,
        tcpMs: 0,
        tlsMs: 0,
        ttfbMs: 0,
        downloadMs: 0,
        totalMs: 0,
        bytes: 0,
      }
      const started = performance.now()
      trace?.push(phase)
      try {
        const response = await network.request(url, {
          ...(step === 1 ? options : { method: 'GET', headers, signal, maxBytes: 1024 * 1024 }),
          phase,
        })
        phase.code = response.status
        return response
      } catch (error) {
        phase.failed = true
        throw error
      } finally {
        phase.totalMs = Math.round((performance.now() - started) * 100) / 100
      }
    }
    let response = await request(current, 1)
    for (
      let step = 0;
      config.maxRedirects &&
      [301, 302, 303, 307, 308].includes(response.status) &&
      response.headers.location;
      step++
    ) {
      if (step >= config.maxRedirects)
        return { ok: false, code: response.status, message: 'Redirect limit reached' }
      const dest = new URL(response.headers.location, current)
      if (
        (dest.origin !== origin && dest.origin !== config.redirectOrigin) ||
        dest.username ||
        dest.password
      )
        return { ok: false, code: response.status, message: 'Redirect blocked' }
      if (dest.origin !== origin) options = { ...options, headers: {} }
      dest.hash = ''
      current = endpoint(dest.href)
      response = await request(current, 1, step + 1)
    }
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
    if (config.journey) return runJourney(config.journey, response, origin, request)
    return { ok: true, code, message: 'HTTP check passed' }
  }),
})
