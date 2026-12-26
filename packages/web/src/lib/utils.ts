import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
export const cn = (...values: ClassValue[]) => twMerge(clsx(values))
export function parseTags(value: FormDataEntryValue | null) {
  return String(value ?? '')
    .split(/[,，]/)
    .map((tag) => tag.trim())
    .filter(Boolean)
}
export const number = (n: number | null | undefined, unit = '', precision = 0) =>
  n == null ? '—' : n.toFixed(precision) + unit
export function localDate(value: number) {
  const date = new Date(value)
  return new Date(value - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}
