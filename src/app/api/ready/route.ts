import type { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { handleReadyRequest } from './ready-response';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<NextResponse> {
  return handleReadyRequest(request, { db: db() });
}
