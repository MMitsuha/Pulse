import { z } from 'zod'
import Ajv from 'ajv'
import { Problem, type Network } from '@pulse/sdk'
import { matchesCondition, parseCondition } from './condition'

type Reply = Awaited<ReturnType<Network['request']>>
type Test = (response: Reply) => boolean
const invalid = (): never => {
  throw new Problem(400, 'invalid_field', 'journey')
}
const name = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,47}$/)
const capture = z.record(name, z.string().max(256)).optional()
const stage = { capture, assertions: z.unknown().optional() }
const journey = z.strictObject({
  ...stage,
  steps: z
    .array(
      z.strictObject({
        ...stage,
        path: z.string().min(1).max(2048),
        status: z.number().int().min(100).max(599).optional(),
      }),
    )
    .max(9)
    .optional(),
})
const length = z.number().int().min(0).max(1048576)
const lengthBound = z
  .strictObject({
    path: z.string(),
    eq: length.optional(),
    min: length.optional(),
    max: length.optional(),
  })
  .refine(
    (v) =>
      (v.eq !== undefined || v.min !== undefined || v.max !== undefined) &&
      (v.min === undefined || v.max === undefined || v.min <= v.max),
  )
const fields = z.union([
  z.strictObject({ keyword: z.string().min(1).max(4096) }),
  z.strictObject({ header: z.string().regex(/^[\w-]+$/), contains: z.string().max(1024) }),
  z.strictObject({ header: z.string().regex(/^[\w-]+$/), equals: z.string().max(1024) }),
  z.strictObject({ size: z.strictObject({ min: length.default(0), max: length.default(1048576) }) }),
  z.strictObject({ length: lengthBound }),
  z.strictObject({ json: z.record(z.string(), z.unknown()) }),
  z.strictObject({ schema: z.record(z.string(), z.unknown()) }),
  z.strictObject({ all: z.array(z.unknown()).min(1).max(20) }),
  z.strictObject({ any: z.array(z.unknown()).min(1).max(20) }),
])
function read(body: string, path: string) {
  let cursor: unknown = JSON.parse(body)
  for (const key of path.split('.')) {
    if (!cursor || typeof cursor !== 'object' || !Object.hasOwn(cursor, key)) return undefined
    cursor = (cursor as Record<string, unknown>)[key]
  }
  return cursor
}
function validatePath(path: string) {
  parseCondition({ path, op: 'exists' })
}

// No external references, pattern compilation or unbounded schema recursion.
function inspect(schema: unknown, depth = 0) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema) || depth > 8) invalid()
  for (const [k, v] of Object.entries(schema as object)) {
    if (k === 'properties') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) invalid()
      for (const item of Object.values(v)) inspect(item, depth + 1)
    } else if (k === 'items') inspect(v, depth + 1)
    else if (k === 'additionalProperties') {
      if (typeof v !== 'boolean') invalid()
    } else if (
      ![
        'type',
        'required',
        'minimum',
        'maximum',
        'minLength',
        'maxLength',
        'minItems',
        'maxItems',
        'enum',
        'const',
      ].includes(k)
    )
      invalid()
  }
}
const cache = new Map<string, Test>()
function compile(raw: unknown, depth = 0): Test {
  if (depth > 5) invalid()
  const item = fields.parse(raw)
  if ('all' in item) {
    const tests = item.all.map((v) => compile(v, depth + 1))
    return (r) => tests.every((f) => f(r))
  }
  if ('any' in item) {
    const tests = item.any.map((v) => compile(v, depth + 1))
    return (r) => tests.some((f) => f(r))
  }
  if ('keyword' in item) return (r) => r.body.includes(item.keyword)
  if ('header' in item)
    return (r) => {
      const value = r.headers[item.header.toLowerCase()]
      return (
        typeof value === 'string' &&
        ('equals' in item ? value === item.equals : value.includes(item.contains))
      )
    }
  if ('size' in item) {
    if (item.size.min > item.size.max) invalid()
    return (r) => {
      const size = Buffer.byteLength(r.body)
      return size >= item.size.min && size <= item.size.max
    }
  }
  if ('json' in item) {
    const condition = parseCondition(item.json)!
    return (r) => matchesCondition(r.body, condition)
  }
  if ('length' in item) {
    validatePath(item.length.path)
    return (r) => {
      try {
        const v = read(r.body, item.length.path)
        if (!Array.isArray(v)) return false
        if (item.length.eq !== undefined && v.length !== item.length.eq) return false
        if (item.length.min !== undefined && v.length < item.length.min) return false
        if (item.length.max !== undefined && v.length > item.length.max) return false
        return true
      } catch {
        return false
      }
    }
  }
  inspect(item.schema)
  const key = JSON.stringify(item.schema)
  if (key.length > 8192) invalid()
  const saved = cache.get(key)
  if (saved) return saved
  const validate = new Ajv({
    strict: true,
    strictTypes: false,
    strictRequired: false,
    ownProperties: true,
    logger: false,
  }).compile(item.schema)
  const test: Test = (r) => {
    try {
      return !!validate(JSON.parse(r.body))
    } catch {
      return false
    }
  }
  if (cache.size >= 64) cache.delete(cache.keys().next().value!)
  cache.set(key, test)
  return test
}
const variable = /\{\{([A-Za-z][\w]{0,47})\}\}/g
export function parseJourney(input: unknown) {
  if (input === undefined) return
  try {
    if (JSON.stringify(input).length > 32768) invalid()
    const plan = journey.parse(input)
    if (!plan.assertions && !plan.steps?.length) invalid()
    const vars = new Set<string>()
    for (const step of [plan, ...(plan.steps ?? [])]) {
      if ('path' in step && typeof step.path === 'string') {
        if (
          !/^\/(?!\/)/.test(step.path) ||
          /[\\#\s]/.test(step.path) ||
          /[{}]/.test(
            step.path.replace(variable, (_, k) => {
              if (!vars.has(k)) invalid()
              return 'v'
            }),
          )
        )
          invalid()
      }
      if (step.assertions !== undefined) compile(step.assertions)
      for (const [key, path] of Object.entries(step.capture ?? {})) {
        validatePath(path)
        vars.add(key)
      }
      if (vars.size > 32) invalid()
    }
    return plan
  } catch {
    return invalid()
  }
}
export async function runJourney(
  plan: NonNullable<ReturnType<typeof parseJourney>>,
  first: Reply,
  origin: string,
  request: (url: string, step: number) => Promise<Reply>,
) {
  const vars = new Map<string, string>()
  let response = first
  const steps = plan.steps ?? []
  for (let i = 0; i <= steps.length; i++) {
    const stage = i ? steps[i - 1] : plan
    if (i) {
      const path = steps[i - 1].path.replace(variable, (_, key) => encodeURIComponent(vars.get(key)!))
      const url = new URL(path, origin)
      if (url.origin !== origin || url.href.length > 8192)
        return { ok: false, message: 'Step URL rejected' }
      response = await request(url.href, i + 1)
      const code = steps[i - 1].status
      if (code ? code !== response.status : response.status < 200 || response.status >= 300)
        return { ok: false, code: response.status, message: 'Unexpected HTTP status at step ' + (i + 1) }
    }
    if (stage.assertions !== undefined && !compile(stage.assertions)(response))
      return { ok: false, code: response.status, message: 'HTTP assertion failed at step ' + (i + 1) }
    for (const [key, path] of Object.entries(stage.capture ?? {})) {
      try {
        const value = read(response.body, path)
        if (
          !['number', 'string', 'boolean'].includes(typeof value) ||
          String(value).length > 512 ||
          ['.', '..'].includes(String(value))
        )
          invalid()
        vars.set(key, String(value))
      } catch {
        return { ok: false, code: response.status, message: 'Variable missing at step ' + (i + 1) }
      }
    }
  }
  return { ok: true, code: response.status, message: 'HTTP check passed' }
}
