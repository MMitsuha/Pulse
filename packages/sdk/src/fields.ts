import { fieldDefault, type Config, type Field } from '@pulse/types'
import { Problem } from './errors'
const isEmpty = (value: unknown) => value === undefined || value === ''
export const isSensitive = (field: Field) => field.secret || field.type === 'secret'
export function publicConfig(fields: Field[], config: Config): Config {
  return Object.fromEntries(
    fields
      .filter((f) => !isSensitive(f) && Object.hasOwn(config, f.key))
      .map((f) => [f.key, config[f.key]]),
  )
}
export function mergeSecrets(fields: Field[], next: Config, prev: Config): Config {
  const output = { ...next }
  for (const f of fields)
    if (isSensitive(f) && isEmpty(next[f.key]) && Object.hasOwn(prev, f.key)) output[f.key] = prev[f.key]
  return output
}
function validValue(field: Field, value: unknown) {
  if (field.type === 'number')
    return (
      typeof value === 'number' &&
      Number.isFinite(value) &&
      (!field.integer || Number.isInteger(value)) &&
      value >= (field.min ?? -Infinity) &&
      value <= (field.max ?? Infinity)
    )
  if (field.type === 'boolean') return typeof value === 'boolean'
  if (field.type === 'json') return typeof value === 'object' && value !== null
  if (field.type === 'select') return field.options?.some((option) => option.value === value)
  return typeof value === 'string' && value.length <= 65536
}
export function parseFields(fields: Field[], input: Config): Config {
  const byKey = new Map<string, Field>()
  for (const field of fields) if (!byKey.has(field.key)) byKey.set(field.key, field)
  for (const key of Object.keys(input)) if (!byKey.has(key)) throw new Problem(400, 'unknown_field', key)
  const output: Config = {}
  for (const field of fields) {
    const { key, when } = field
    if (when && (input[when.key] ?? byKey.get(when.key)?.default) !== when.value) continue
    const value = input[key] ?? fieldDefault(field, input)
    if (isEmpty(value)) {
      if (field.required) throw new Problem(400, 'required', key)
      continue
    }
    if (!validValue(field, value)) throw new Problem(400, 'invalid_field', key)
    output[key] = value
  }
  return output
}

/** Avoid forwarding an earlier secret to a newly configured destination. */
export function guardDestination(fields: Field[], prior: Config, submitted: Config, normalized: Config) {
  if (
    !fields.some(
      (f) => f.destination && prior[f.key] !== undefined && normalized[f.key] !== prior[f.key],
    )
  )
    return
  for (const field of fields) {
    const existing = prior[field.key]
    if (field.destination || !isSensitive(field) || existing == null || existing === '') continue
    if (typeof existing === 'object' && Object.keys(existing).length === 0) continue
    if (isEmpty(submitted[field.key])) throw new Problem(400, 'destination_changed', field.key)
  }
}
