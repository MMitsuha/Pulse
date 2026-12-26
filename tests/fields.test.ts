import { expect, it } from 'vitest'
import { parseFields, type Field } from '../packages/sdk/src'

const fields: Field[] = [
  {
    key: 'retries',
    label: { en: 'Retries', zh: '重试次数' },
    type: 'number',
    required: true,
    when: { key: 'enabled', value: true },
  },
  { key: 'enabled', label: { en: 'Enabled', zh: '启用' }, type: 'boolean', default: true },
]

it('uses later field defaults for conditions and honors explicit false and zero', () => {
  expect(parseFields(fields, { retries: 0 })).toEqual({ retries: 0, enabled: true })
  expect(parseFields(fields, { enabled: false, retries: 'ignored' })).toEqual({ enabled: false })
  expect(() => parseFields(fields, {})).toThrow(
    expect.objectContaining({ code: 'required', field: 'retries' }),
  )
})

it('rejects unknown keys before checking required fields', () => {
  expect(() => parseFields(fields, { extra: 0 })).toThrow(
    expect.objectContaining({ code: 'unknown_field', field: 'extra' }),
  )
})
