import { test as base, expect } from '@playwright/test'
import { fixture } from '../helpers/app'
export const test = base.extend<{ pulse: Awaited<ReturnType<typeof fixture>> }>({
  pulse: async ({}, use) => {
    const app = await fixture({ allowedHosts: ['127.0.0.1'] })
    try {
      await use(app)
    } finally {
      await app.close()
    }
  },
})
export { expect }
