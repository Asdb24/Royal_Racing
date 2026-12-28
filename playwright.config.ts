import crypto from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

const siteUrl = process.env.SITE_URL || 'http://127.0.0.1:3100';
const databaseUrl = process.env.DATABASE_URL || 'postgres://royal:royal@127.0.0.1:5433/royal';
const authSecret = process.env.AUTH_SECRET || crypto.randomBytes(32).toString('base64url');
const ticketSecret = process.env.TICKET_SECRET || crypto.randomBytes(32).toString('base64url');
const paymentSimulatorSecret =
  process.env.PAYMENT_SIMULATOR_SECRET || crypto.randomBytes(32).toString('base64url');
const jobsSecret = process.env.JOBS_SECRET || crypto.randomBytes(32).toString('base64url');
const smtpUrl = process.env.SMTP_URL || 'smtp://127.0.0.1:1025';
const mailFrom = process.env.MAIL_FROM || 'Royal Racing <noreply@royal-racing.example>';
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
            AUTH_SECRET: authSecret,
            TICKET_SECRET: ticketSecret,
            PAYMENT_SIMULATOR_SECRET: paymentSimulatorSecret,
            JOBS_SECRET: jobsSecret,
            SMTP_URL: smtpUrl,
            MAIL_FROM: mailFrom,
            ...(devMode ? { NEXT_TELEMETRY_DISABLED: '1' } : {}),
          },
        },
});
