import { defineConfig, devices } from '@playwright/test';

const siteUrl = process.env.SITE_URL || 'http://127.0.0.1:3100';
const databaseUrl = process.env.DATABASE_URL || 'postgres://royal:royal@127.0.0.1:5433/royal';
const skipBuild = process.env.PLAYWRIGHT_SKIP_BUILD === '1';
const devMode = process.env.E2E_DEV_MODE === '1';
const port = new URL(siteUrl).port || '3100';
const buildPrefix = process.platform === 'win32' ? 'npm.cmd run build && ' : 'npm run build && ';
const serverCommand = devMode
  ? `node node_modules/next/dist/bin/next dev -p ${port}`
  : skipBuild
    ? 'node scripts/start-standalone.mjs'
    : `${buildPrefix}node scripts/start-standalone.mjs`;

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
  webServer:
    process.env.PLAYWRIGHT_EXTERNAL_SERVER === '1'
      ? undefined
      : {
          command: serverCommand,
          url: siteUrl,
          reuseExistingServer: false,
          timeout: 120_000,
          env: {
            ...process.env,
            DATABASE_URL: databaseUrl,
            SITE_URL: siteUrl,
            ...(devMode ? { NEXT_TELEMETRY_DISABLED: '1' } : {}),
          },
        },
});
