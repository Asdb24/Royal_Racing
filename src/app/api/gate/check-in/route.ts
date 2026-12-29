import { NextResponse } from 'next/server';
import { checkInTicketAction } from '@/app/[locale]/gate/_actions/check-in-actions';
import type { GateActionState } from '@/ui/gate';

export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 16_384;
const NO_STORE = { 'Cache-Control': 'no-store' };
const BEFORE_FIRST_SCAN: GateActionState = {
  status: 'idle', outcome: null, authError: null, stats: null,
  nextScanId: '', lastSubmittedCode: '', lastScanId: '', seq: 0,
};

function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * The scanner checks tickets here instead of through its form action. Next.js runs
 * server actions one after another, so one request lost on a weak network would hold
 * back every later scan. A plain request can be given up after a few seconds.
 */
export async function POST(request: Request): Promise<NextResponse> {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: 'FORBIDDEN' }, { status: 403, headers: NO_STORE });
  }
  const length = Number(request.headers.get('content-length') ?? Number.NaN);
  if (!(length <= MAX_BODY_BYTES)) {
    return NextResponse.json({ error: 'TOO_LARGE' }, { status: 413, headers: NO_STORE });
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: 'BAD_REQUEST' }, { status: 400, headers: NO_STORE });
  }
  const result = await checkInTicketAction(BEFORE_FIRST_SCAN, form);
  return NextResponse.json(result, { headers: NO_STORE });
}
