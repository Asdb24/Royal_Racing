import { defineConfig, devices } from '@playwright/test';

const siteUrl = process.env.SITE_URL || 'http://127.0.0.1:3100';
const databaseUrl = process.env.DATABASE_URL || 'postgres://royal:royal@127.0.0.1:5433/royal';
const skipBuild = process.env.PLAYWRIGHT_SKIP_BUILD === '1';
const buildPrefix = process.platform === 'win32' ? 'npm.cmd run build && ' : 'npm run build && ';

export default defineConfig({
  testDir: './e2e',
  use: {
    baseURL: siteUrl,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: skipBuild
      ? 'node scripts/start-standalone.mjs'
      : `${buildPrefix}node scripts/start-standalone.mjs`,
    url: siteUrl,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl,
      SITE_URL: siteUrl,
    },
  },
});
