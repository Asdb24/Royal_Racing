import type { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { getViewer } from '@/modules/identity';
import { handleWithdrawResaleResponse } from '../item-response';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params;
  const database = db();
  const viewer = await getViewer(database, request.headers);
  return handleWithdrawResaleResponse(request, id, {
    db: database,
    viewer,
    siteUrl: env().SITE_URL,
  });
}
