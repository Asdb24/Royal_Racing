import crypto from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

const siteUrl = process.env.SITE_URL || 'http://127.0.0.1:3100';
const databaseUrl = process.env.DATABASE_URL || 'postgres://royal:royal@127.0.0.1:5433/royal';
// Specs sign webhooks and read tickets with the same secrets the server gets.
for (const name of ['AUTH_SECRET', 'TICKET_SECRET', 'PAYMENT_SIMULATOR_SECRET', 'JOBS_SECRET']) {
  process.env[name] ||= crypto.randomBytes(32).toString('base64url');
}
process.env.SITE_URL = siteUrl;
process.env.DATABASE_URL = databaseUrl;
const mailFrom = process.env.MAIL_FROM || 'Royal Racing <noreply@royal-racing.example>';
const skipBuild = process.env.PLAYWRIGHT_SKIP_BUILD === '1';
// The demo entrance changes the header and the sign-in page, so its specs get a run of their own.
const DEMO_SPECS = '**/demo*.spec.ts';
const demoRun = process.env.E2E_DEMO === '1';
const devMode = process.env.E2E_DEV_MODE === '1';
// Each worker needs about 1 GB of memory. By default Playwright starts one for every two CPU cores.
const workers = Number(process.env.E2E_WORKERS);
const port = new URL(siteUrl).port || '3100';
// Test mail always goes to the catcher of this run, never to a real server.
process.env.SMTP_URL = `smtp://127.0.0.1:${Number(port) + 7000}`;
process.env.MAIL_API_URL = `http://127.0.0.1:${Number(port) + 8000}`;
const buildPrefix = process.platform === 'win32' ? 'npm.cmd run build && ' : 'npm run build && ';
const serverCommand = devMode
  ? `node node_modules/next/dist/bin/next dev -p ${port}`
  : skipBuild
    ? 'node scripts/start-standalone.mjs'
    : `${buildPrefix}node scripts/start-standalone.mjs`;

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/support/global-setup.ts',
  ...(workers > 0 ? { workers } : {}),
  use: {
    baseURL: siteUrl,
  },
  projects: demoRun ? [{ name: 'demo', testMatch: DEMO_SPECS, use: { ...devices['Desktop Chrome'] } }] : [
    {
      name: 'chromium',
      testIgnore: ['admin.spec.ts', DEMO_SPECS],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // Changes the booking rules every other spec relies on, so it runs last.
      name: 'booking-rules',
      testMatch: 'admin.spec.ts',
      dependencies: ['chromium'],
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
            MAIL_FROM: mailFrom,
            DEMO_MODE: String(demoRun),
            // The start script reads .env, which must not move the port or bring in Stripe keys.
            PORT: port,
            STRIPE_SECRET_KEY: '',
            STRIPE_WEBHOOK_SECRET: '',
            ...(devMode ? { NEXT_TELEMETRY_DISABLED: '1' } : {}),
          },
        },
});
