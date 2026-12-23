import { defineConfig } from 'vitest/config'
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'packages/**/*.test.ts', 'plugins/**/*.test.ts'],
    testTimeout: 15000,
    hookTimeout: 20000,
  },
})
