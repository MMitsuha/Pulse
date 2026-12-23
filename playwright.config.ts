import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './tests/browser',
  timeout: 45000,
  expect: { timeout: 8000 },
  fullyParallel: false,
  workers: 1,
  use: {
    browserName: 'chromium',
    headless: true,
    viewport: { width: 1440, height: 920 },
    locale: 'zh-CN',
    colorScheme: 'light',
    ...(process.env.PULSE_CHROME ? { launchOptions: { executablePath: process.env.PULSE_CHROME } } : {}),
    screenshot: 'only-on-failure',
    trace: 'off',
  },
  reporter: 'list',
})
