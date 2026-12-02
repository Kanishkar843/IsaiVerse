import { defineConfig, devices } from '@playwright/test'

const externalOrigin = process.env.ISAI_E2E_ORIGIN
const origin = externalOrigin ?? 'http://127.0.0.1:4175'

export default defineConfig({
  testDir: './e2e',
  timeout: 75_000,
  workers: 1,
  use: {
    ...devices['Desktop Chrome'],
    baseURL: origin,
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
    trace: 'retain-on-failure',
  },
  webServer: externalOrigin ? undefined : {
    command: 'npm run build && npm run preview -- --host 127.0.0.1 --port 4175 --strictPort --bypass-lock',
    url: origin,
    reuseExistingServer: false,
    timeout: 60_000,
  },
})
