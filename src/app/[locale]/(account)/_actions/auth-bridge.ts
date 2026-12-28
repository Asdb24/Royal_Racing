import { cookies, headers } from 'next/headers';
import { after } from 'next/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { getSharedAuth, registerAuthBackground } from '@/modules/identity';
import { parseSetCookieHeaders } from './set-cookie';

const DEFAULT_RETRY_SECONDS = 60;

registerAuthBackground((work) => {
  after(() => work);
});

export interface AuthApiResponse {
  status: number;
  data: unknown;
  retryAfterSeconds: number | null;
}

function parseRetryAfter(res: Response): number | null {
  if (res.status !== 429) return null;
  const raw = res.headers.get('x-retry-after') ?? res.headers.get('retry-after');
  if (raw) {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return DEFAULT_RETRY_SECONDS;
}

async function applyCookies(res: Response): Promise<void> {
  const rawHeaders =
    typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  if (rawHeaders.length === 0) return;

  const parsed = parseSetCookieHeaders(rawHeaders);
  const cookieStore = await cookies();
  for (const item of parsed) {
    cookieStore.set(item.name, item.value, item.options);
  }
}

async function buildForwardHeaders(isPost: boolean): Promise<Headers> {
  const incoming = await headers();
  const forwarded = new Headers();
  const cookieHeader = incoming.get('cookie');
  const userAgent = incoming.get('user-agent');
  const xff = incoming.get('x-forwarded-for');
  const acceptLanguage = incoming.get('accept-language');

  if (cookieHeader) forwarded.set('cookie', cookieHeader);
  if (userAgent) forwarded.set('user-agent', userAgent);
  if (xff) forwarded.set('x-forwarded-for', xff);
  if (acceptLanguage) forwarded.set('accept-language', acceptLanguage);
  forwarded.set('origin', env().SITE_URL);
  if (isPost) forwarded.set('content-type', 'application/json');
  return forwarded;
}

export async function callAuthApi(
  path: string,
  init: { method: 'GET' | 'POST'; body?: Record<string, unknown> },
): Promise<AuthApiResponse> {
  const isPost = init.method === 'POST';
  const requestHeaders = await buildForwardHeaders(isPost);
  const url = `${env().SITE_URL}/api/auth${path}`;
  const req = new Request(url, {
    method: init.method,
    headers: requestHeaders,
    body: isPost ? JSON.stringify(init.body ?? {}) : undefined,
  });

  const auth = getSharedAuth(db());
  const res = await auth.handler(req);
  await applyCookies(res);

  let data: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      data = null;
    }
  }

  return {
    status: res.status,
    data,
    retryAfterSeconds: parseRetryAfter(res),
  };
}
