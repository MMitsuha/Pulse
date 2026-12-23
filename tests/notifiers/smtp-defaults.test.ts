import { expect, it } from 'vitest'
import { parseFields } from '../../packages/sdk/src'
import { fieldDefaults } from '../../packages/web/src/components/schema-form'
import { configs, provider } from './fixtures'
it.each([
  {},
  { port: 465 },
  { secure: true },
  { port: 2525, secure: true },
  { port: 465, secure: false },
])('keeps the provider, form and SDK in agreement for SMTP %o', (choice) => {
  const email = provider('email')
  const raw = { ...configs.email, ...choice }
  const expected = email.validate(raw)
  expect(email.validate(parseFields(email.fields, raw))).toEqual(expected)
  expect(email.validate(fieldDefaults(email.fields, raw))).toEqual(expected)
})
