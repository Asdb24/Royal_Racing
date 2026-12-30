import { NextResponse } from 'next/server';
import { runJobs, type RunJobsDeps } from '@/modules/outbox';
import type { Db } from '@/db/client';
import { bearerMatches } from './bearer';
import { handleDemoResetRequest } from './demo-reset-response';

export { bearerMatches };

export async function handleJobsRequest(
  request: Request,
  deps: {
    db: Db;
    secret: string;
    jobsDeps: RunJobsDeps;
    demoMode?: boolean;
    dataDir?: string | null;
  },
): Promise<NextResponse> {
  if (new URL(request.url).searchParams.get('task') === 'demo-reset') {
    return handleDemoResetRequest(request, {
      db: deps.db,
      secret: deps.secret,
      demoMode: deps.demoMode === true,
      dataDir: deps.dataDir,
    });
  }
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
