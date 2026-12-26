import { z } from 'zod'

export const providerId = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/)
export const providerConfig = z.record(z.string(), z.unknown()).default({})
export const clearSecrets = z.array(z.string().max(64)).max(30).default([])
export const offsetMin = z.number().int().min(-720).max(840)

// Both database drivers must be able to round-trip the value as UTF-8 text.
export function isDatabaseText(value: string) {
  return !value.includes('\0') && !/\p{Surrogate}/u.test(value)
}
