import { NextResponse } from 'next/server';
import { checkInTicketAction } from '@/app/[locale]/gate/_actions/check-in-actions';
import { readBodyWithLimit } from '@/lib/read-body';
import { checkSameOrigin } from '@/security/check-origin';
import type { GateActionState } from '@/ui/gate';

export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 16_384;
const NO_STORE = { 'Cache-Control': 'no-store' };
const BEFORE_FIRST_SCAN: GateActionState = {
  status: 'idle', outcome: null, authError: null, stats: null,
  nextScanId: '', lastSubmittedCode: '', lastScanId: '', seq: 0,
};

/**
 * Compares Origin against SITE_URL when configured (never trusting unverified forwarded
 * headers because Request does not expose the peer socket IP), falling back to request host + scheme.
 */
function isSameOrigin(request: Request): boolean {
  if (request.headers.get('sec-fetch-site')?.trim().toLowerCase() === 'cross-site') return false;
  try {
    const origin = new URL(request.headers.get('origin') ?? '');
    if (origin.origin === 'null' || (origin.protocol !== 'http:' && origin.protocol !== 'https:')) {
      return false;
    }
    const siteUrl = process.env.SITE_URL?.trim();
    if (siteUrl) return checkSameOrigin(request, siteUrl);
    const host = request.headers.get('host')?.trim();
    const protocol = new URL(request.url).protocol.replace(/:$/, '');
    if (!host || (protocol !== 'http' && protocol !== 'https')) return false;
    return new URL(`${protocol}://${host}`).origin === origin.origin;
  } catch {
    return false;
  }
}

function refuse(error: 'FORBIDDEN' | 'TOO_LARGE' | 'BAD_REQUEST', status: number): NextResponse {
  return NextResponse.json({ error }, { status, headers: NO_STORE });
}

/**
 * The scanner checks tickets here instead of through its form action. Next.js runs
 * server actions one after another, so one request lost on a weak network would hold
 * back every later scan. A plain request can be given up after a few seconds.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!isSameOrigin(request)) return refuse('FORBIDDEN', 403);
  const mediaType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (mediaType !== 'application/x-www-form-urlencoded') {
    return refuse('BAD_REQUEST', 400);
  }
  // A phone that loses its signal half way ends the body early.
  const body = await readBodyWithLimit(request, MAX_BODY_BYTES).catch(() => undefined);
  if (body === undefined) return refuse('BAD_REQUEST', 400);
  if (body === null) return refuse('TOO_LARGE', 413);
  const form = new FormData();
  for (const [key, value] of new URLSearchParams(body)) form.append(key, value);
  const result = await checkInTicketAction(BEFORE_FIRST_SCAN, form);
  const isRateLimited = result.authError === 'RATE_LIMITED';
  const status = isRateLimited ? 429 : 200;
  const headers = isRateLimited
    ? { ...NO_STORE, 'Retry-After': String(Math.max(1, Math.ceil(result.retryAfterSeconds ?? 1))) }
    : NO_STORE;
  return NextResponse.json(result, { status, headers });
}
