import path from 'node:path';
import type { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { handleDemoResetRequest, handleDemoResetStatusRequest } from '../demo-reset-response';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<NextResponse> {
  const config = env();
  return handleDemoResetStatusRequest(request, {
    db: db(),
    secret: config.JOBS_SECRET,
    demoMode: config.DEMO_MODE,
  });
}

export async function POST(request: Request): Promise<NextResponse> {
  const config = env();
  return handleDemoResetRequest(request, {
    db: db(),
    secret: config.JOBS_SECRET,
    demoMode: config.DEMO_MODE,
    dataDir: path.resolve(process.cwd(), 'data'),
  });
}
