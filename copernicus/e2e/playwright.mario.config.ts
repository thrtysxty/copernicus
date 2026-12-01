import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '.',
  testMatch: ['**/mario-autonomous-build.spec.ts', '**/mario-fix103.spec.ts'],
  timeout: 360_000,
  retries: 0,
  workers: 1,
  reporter: [['list']],
})
