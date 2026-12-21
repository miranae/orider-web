import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e/tests',
  // Synthetic hooks are wired only by each suite's dedicated Vite config.
  // 전용 fixture/포트/브라우저 설정: e2e/{club-week-resilience,club-meeting-entry,running-parity,club-spectator}.config.ts.
  testIgnore: ['**/mobile-keyboard.spec.ts', '**/club-week-resilience.spec.ts', '**/club-meeting-entry.spec.ts', '**/external-meeting-notice.spec.ts', '**/running-parity.spec.ts', '**/club-spectator-continuity.spec.ts'],
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : 2,
  reporter: [['html', { open: 'never' }]],
  timeout: 45000,

  globalSetup: './e2e/global-setup.ts',
  globalTeardown: './e2e/global-teardown.ts',

  use: {
    baseURL: 'http://localhost:5174',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },

  projects: [
    {
      name: 'desktop',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'tablet',
      use: { ...devices['Desktop Chrome'], viewport: { width: 768, height: 1024 } },
    },
    {
      name: 'mobile',
      use: { ...devices['Pixel 5'], viewport: { width: 390, height: 844 } },
    },
  ],

  webServer: {
    command: 'npx vite --mode e2e --port 5174',
    url: 'http://localhost:5174',
    reuseExistingServer: !process.env.CI,
    timeout: 30000,
  },
});
