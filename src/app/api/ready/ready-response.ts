import { NextResponse } from 'next/server';
import type { Db } from '@/db/client';
import { checkReadiness } from '@/db/readiness';
import { createRequestLogger, getRequestId } from '@/lib/logger';

export async function handleReadyRequest(
  request: Request,
  deps: { db: Db; expectedMigrations?: number; timeoutMs?: number; journalPath?: string },
): Promise<NextResponse> {
  const requestId = getRequestId(request.headers);
  const logger = createRequestLogger(requestId);
  const report = await checkReadiness(deps.db, {
    expectedMigrations: deps.expectedMigrations,
    timeoutMs: deps.timeoutMs,
    journalPath: deps.journalPath,
  });
  const httpStatus = report.status === 'not_ready' ? 503 : 200;
  if (report.status === 'not_ready') {
    logger.warn('health.ready_failed', {
      status: report.status,
      database: report.database,
      migrations: report.migrations,
      deadJobs: report.deadJobs,
    });
  }
  return NextResponse.json(report, {
    status: httpStatus,
    headers: {
      'Cache-Control': 'no-store',
      'x-request-id': requestId,
    },
  });
}
