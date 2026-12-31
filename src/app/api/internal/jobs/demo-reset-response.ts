import { NextResponse } from 'next/server';
import type { Db } from '@/db/client';
import { createRequestLogger, getRequestId } from '@/lib/logger';
import { readDemoLastResetAt, runDemoReset } from '@/modules/demo';
import { bearerMatches } from './bearer';

function authorize(
  request: Request,
  deps: { secret: string; demoMode: boolean },
  baseHeaders: Record<string, string>,
): NextResponse | null {
  // Must refuse with 404 before doing anything when DEMO_MODE is off, even with valid secret.
  if (!deps.demoMode) {
    return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404, headers: baseHeaders });
  }
  if (!bearerMatches(deps.secret, request.headers.get('authorization'))) {
    return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401, headers: baseHeaders });
  }
  return null;
}

export async function handleDemoResetStatusRequest(
  request: Request,
  deps: { db: Db; secret: string; demoMode: boolean },
): Promise<NextResponse> {
  const requestId = getRequestId(request.headers);
  const baseHeaders = { 'Cache-Control': 'no-store', 'x-request-id': requestId };
  const denied = authorize(request, deps, baseHeaders);
  if (denied) return denied;
  const lastReset = await readDemoLastResetAt(deps.db);
  return NextResponse.json(
    { lastResetAt: lastReset ? lastReset.toISOString() : null },
    { status: 200, headers: baseHeaders },
  );
}

export async function handleDemoResetRequest(
  request: Request,
  deps: { db: Db; secret: string; demoMode: boolean; dataDir?: string | null; onRestored?: () => void },
): Promise<NextResponse> {
  const requestId = getRequestId(request.headers);
  const baseHeaders = { 'Cache-Control': 'no-store', 'x-request-id': requestId };
  const denied = authorize(request, deps, baseHeaders);
  if (denied) return denied;

  const logger = createRequestLogger(requestId);
  if (request.headers.get('x-rr-scheduler') === '1') {
    const lastReset = await readDemoLastResetAt(deps.db);
    const todayUtc = new Date().toISOString().slice(0, 10);
    if (lastReset && lastReset.toISOString().slice(0, 10) === todayUtc) {
      logger.info('demo.reset_skipped_already_done_today', { lastResetAt: lastReset.toISOString() });
      return NextResponse.json(
        { skipped: true, lastResetAt: lastReset.toISOString() },
        { status: 200, headers: baseHeaders },
      );
    }
  }

  const started = Date.now();
  const result = await runDemoReset(deps.db, {
    demoMode: true,
    dataDir: deps.dataDir,
  });

  if (!result.ok) {
    const status = result.error === 'ALREADY_RUNNING' || result.error === 'LEASE_LOST' ? 409 : 404;
    logger.warn('demo.reset_rejected', { status, error: result.error });
    return NextResponse.json({ error: result.error }, { status, headers: baseHeaders });
  }

  deps.onRestored?.();
  logger.info('demo.reset_completed', {
    durationMs: Date.now() - started,
    deletedOrders: result.value.deletedOrders,
    deletedExpiredDemoUsers: result.value.deletedExpiredDemoUsers,
    deletedStaleRealUsers: result.value.deletedStaleRealUsers,
    skippedActiveCheckouts: result.value.skippedActiveCheckouts,
    invoiceCounterReset: result.value.invoiceCounterReset,
    contentRestored: result.value.contentRestored,
  });
  return NextResponse.json(result.value, { status: 200, headers: baseHeaders });
}
