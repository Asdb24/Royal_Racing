import type { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { getViewer } from '@/modules/identity';
import { handleCreateResaleResponse, handleListResaleResponse } from './list-response';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<NextResponse> {
  const database = db();
  const viewer = await getViewer(database, request.headers);
  return handleListResaleResponse(request, { db: database, viewer });
}

export async function POST(request: Request): Promise<NextResponse> {
  const database = db();
  const viewer = await getViewer(database, request.headers);
  return handleCreateResaleResponse(request, { db: database, viewer, siteUrl: env().SITE_URL });
}
