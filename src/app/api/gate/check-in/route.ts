import { NextResponse } from 'next/server';
import { checkInTicketAction } from '@/app/[locale]/gate/_actions/check-in-actions';
import { readBodyWithLimit } from '@/lib/read-body';
import type { GateActionState } from '@/ui/gate';

export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 16_384;
const NO_STORE = { 'Cache-Control': 'no-store' };
const BEFORE_FIRST_SCAN: GateActionState = {
  status: 'idle', outcome: null, authError: null, stats: null,
  nextScanId: '', lastSubmittedCode: '', lastScanId: '', seq: 0,
};

/** Compares the page's own address with the one this request was sent to, as seen in front of any proxy. */
function isSameOrigin(request: Request): boolean {
  const firstOf = (name: string) => request.headers.get(name)?.split(',')[0]?.trim() || null;
  if (request.headers.get('sec-fetch-site') === 'cross-site') return false;
  const host = firstOf('x-forwarded-host') ?? request.headers.get('host');
  try {
    const origin = new URL(request.headers.get('origin') ?? '');
    const protocol = firstOf('x-forwarded-proto') ?? origin.protocol.replace(/:$/, '');
    return host !== null && origin.origin !== 'null' && new URL(`${protocol}://${host}`).origin === origin.origin;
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
  return NextResponse.json(result, { headers: NO_STORE });
}
