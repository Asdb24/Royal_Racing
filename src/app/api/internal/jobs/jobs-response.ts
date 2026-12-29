import { createHash, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { runJobs, type RunJobsDeps } from '@/modules/outbox';
import type { Db } from '@/db/client';

function sha256Digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

export function bearerMatches(expected: string, headerValue: string | null): boolean {
  if (!expected || !headerValue) return false;
  const match = /^Bearer (\S+)$/.exec(headerValue);
  const provided = match?.[1];
  if (!provided) return false;
  return timingSafeEqual(sha256Digest(expected), sha256Digest(provided));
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
