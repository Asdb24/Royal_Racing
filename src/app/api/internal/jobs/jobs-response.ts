import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { runJobs, type RunJobsDeps } from '@/modules/outbox';
import type { Db } from '@/db/client';

function bearerMatches(expected: string, headerValue: string | null): boolean {
  if (!expected || !headerValue) return false;
  const match = /^Bearer (\S+)$/.exec(headerValue);
  const provided = match?.[1];
  if (!provided) return false;
  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

export async function handleJobsRequest(
  request: Request,
  deps: { db: Db; secret: string; jobsDeps: RunJobsDeps },
): Promise<NextResponse> {
  if (!bearerMatches(deps.secret, request.headers.get('authorization'))) {
    return NextResponse.json(
      { error: 'UNAUTHORIZED' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const result = await runJobs(deps.db, deps.jobsDeps);
  return NextResponse.json(result, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
