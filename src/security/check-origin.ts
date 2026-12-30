import { env } from '@/env';

/**
 * Verifies that a state-changing request carries an Origin header matching SITE_URL.
 */
export function checkSameOrigin(request: Request, siteUrl?: string): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    const expected = new URL(siteUrl ?? env().SITE_URL).origin;
    const actual = new URL(origin).origin;
    return actual === expected;
  } catch {
    return false;
  }
}
