import { Problem } from '@pulse/sdk'

type Scalar = string | number | boolean | null
type Condition = { path: string; op: string; value?: Scalar }
const operators = new Set(['eq', 'ne', 'exists', 'contains', 'gt', 'gte', 'lt', 'lte'])
const unsafeKeys = new Set(['__proto__', 'prototype', 'constructor'])

export function parseCondition(raw: unknown): Condition | undefined {
  const invalid = () => new Problem(400, 'invalid_field', 'jsonCondition')
  if (raw === undefined) return
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw invalid()
  if (Object.keys(raw).some((key) => !['path', 'op', 'value'].includes(key))) throw invalid()
  const { path, op, value } = raw as Record<string, unknown>
  if (typeof path !== 'string' || path.length > 256 || typeof op !== 'string' || !operators.has(op))
    throw invalid()
  const parts = path.split('.')
  if (parts.length > 32 || parts.some((key) => !/^[a-zA-Z0-9_-]+$/.test(key) || unsafeKeys.has(key)))
    throw invalid()
  if (op === 'exists') {
    if (Object.hasOwn(raw, 'value')) throw invalid()
    return { path, op }
  }
  if (
    value !== null &&
    typeof value !== 'boolean' &&
    typeof value !== 'number' &&
    typeof value !== 'string'
  )
    throw invalid()
  if (typeof value === 'number' && !Number.isFinite(value)) throw invalid()
  if (typeof value === 'string' && value.length > 4096) throw invalid()
  if (op === 'contains' && typeof value !== 'string') throw invalid()
  if (['gt', 'gte', 'lt', 'lte'].includes(op) && typeof value !== 'number') throw invalid()
  return { path, op, value }
}

/** Traverse JSON data only. Missing keys fail every comparison, including inequality. */
export function matchesCondition(body: string, { path, op, value }: Condition) {
  let current: unknown
  try {
    current = JSON.parse(body)
  } catch {
    return false
  }
  for (const key of path.split('.')) {
    if (typeof current !== 'object' || current === null || !Object.hasOwn(current, key)) return false
    if (Array.isArray(current) && !/^(0|[1-9]\d*)$/.test(key)) return false
    current = (current as Record<string, unknown>)[key]
  }
  if (op === 'exists') return true
  if (op === 'eq') return current === value
  if (op === 'ne') return current !== value
  if (op === 'contains')
    return typeof current === 'string' && typeof value === 'string' && current.includes(value)
  if (typeof current !== 'number' || typeof value !== 'number' || !Number.isFinite(current)) return false
  switch (op) {
    case 'gt':
      return current > value
    case 'gte':
      return current >= value
    case 'lt':
      return current < value
    case 'lte':
      return current <= value
    default:
      return false
  }
}
