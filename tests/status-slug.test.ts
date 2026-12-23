import { expect, it } from 'vitest'
import { statusSlugSchema } from '../packages/types/src/status'
import { statusSlug } from '../packages/web/src/pages/status/slug'

it.each([
  ['  My   API    Status  ', 'my-api-status'],
  ['  ---Case__Test / Staging 🚦  2026!', 'case-test-staging-2026'],
  ['ＡＰＩ　Ｖ２', 'api-v2'],
  ['Café & Déjà Vu', 'cafe-deja-vu'],
  ['北京 API 服务状态', 'bei-jing-api-fu-wu-zhuang-tai'],
  ['重庆服务API 2', 'chong-qing-fu-wu-api-2'],
  ['a'.repeat(63) + '___b', 'a'.repeat(63)],
  ['S'.repeat(90), 's'.repeat(64)],
])('normalizes %s to a valid public slug', (input, expected) => {
  const slug = statusSlug(input)
  expect(slug).toBe(expected)
  expect(statusSlugSchema.parse(slug)).toBe(slug)
  expect(statusSlug(slug)).toBe(slug)
})

it('keeps a single pending separator during typing, but never publishes it', () => {
  expect(statusSlug('API  ', true)).toBe('api-')
  expect(statusSlug('API-- ', true)).toBe('api-')
  expect(statusSlug('API-')).toBe('api')
  expect(statusSlug('  -- _ 🚥 ')).toBe('')
  expect(statusSlug('')).toBe('')
})
