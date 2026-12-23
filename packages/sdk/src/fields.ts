import { fieldDefault, type Config, type Field } from '@pulse/types'
import { Problem } from './errors'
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
    if (
      isSensitive(f) &&
      (next[f.key] === undefined || next[f.key] === '') &&
      Object.hasOwn(prev, f.key)
    )
      output[f.key] = prev[f.key]
  return output
}
export function parseFields(fields: Field[], input: Config): Config {
  const output: Config = {}
  for (const key of Object.keys(input))
    if (!fields.some((f) => f.key === key)) throw new Problem(400, 'unknown_field', key)
  for (const f of fields) {
    if (
      f.when &&
      (input[f.when.key] ?? fields.find((d) => d.key === f.when?.key)?.default) !== f.when.value
    )
      continue
    const v = input[f.key] ?? fieldDefault(f, input)
    if (v === undefined || v === '') {
      if (f.required) throw new Problem(400, 'required', f.key)
      continue
    }
    const valid =
      f.type === 'number'
        ? typeof v === 'number' &&
          Number.isFinite(v) &&
          (!f.integer || Number.isInteger(v)) &&
          v >= (f.min ?? -Infinity) &&
          v <= (f.max ?? Infinity)
        : f.type === 'boolean'
          ? typeof v === 'boolean'
          : f.type === 'json'
            ? typeof v === 'object' && v !== null
            : f.type === 'select'
              ? f.options?.some((o) => o.value === v)
              : typeof v === 'string' && v.length <= 65536
    if (!valid) throw new Problem(400, 'invalid_field', f.key)
    output[f.key] = v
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
    if (submitted[field.key] === undefined || submitted[field.key] === '')
      throw new Problem(400, 'destination_changed', field.key)
  }
}
