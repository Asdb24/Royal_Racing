import path from 'node:path';

/** Set by playwright.config.ts, so every spec talks to the same site and database. */
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing: run these tests through playwright.config.ts`);
  return value;
}

export const SITE_URL = required('SITE_URL');
export const SMTP_URL = required('SMTP_URL');
export const MAIL_API_URL = required('MAIL_API_URL');
export const SHOTS_DIR = process.env.SCREENSHOT_DIR || path.resolve('test-results', 'shots');

export function serverSecret(name: 'TICKET_SECRET' | 'PAYMENT_SIMULATOR_SECRET' | 'JOBS_SECRET'): string {
  return required(name);
}

/** Selling tests create and delete orders, so they only run on a throwaway database. */
export function disposableDatabaseUrl(): string {
  const url = required('DATABASE_URL');
  const name = new URL(url).pathname.slice(1);
  if (!name.startsWith('rr_test_')) {
    throw new Error(`Refusing to change orders in "${name}": the database name must start with rr_test_`);
  }
  return url;
}
