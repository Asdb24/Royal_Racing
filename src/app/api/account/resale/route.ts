import type { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getViewer } from '@/modules/identity';
import { handleAccountResaleResponse } from './account-resale-response';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<NextResponse> {
  const database = db();
  const viewer = await getViewer(database, request.headers);
  return handleAccountResaleResponse({ db: database, viewer });
}
