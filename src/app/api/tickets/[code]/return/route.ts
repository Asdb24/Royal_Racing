import type { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getViewer } from '@/modules/identity';
import { handleReturnTicketRequest } from './return-response';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ code: string }> },
): Promise<NextResponse> {
  const { code } = await context.params;
  const database = db();
  return handleReturnTicketRequest(request, { code }, {
    db: database,
    viewer: await getViewer(database, request.headers),
  });
}
