import type { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getViewer } from '@/modules/identity';
import { handleDeclineTransferRequest } from './decline-response';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token } = await context.params;
  const database = db();
  return handleDeclineTransferRequest(request, { token }, {
    db: database,
    viewer: await getViewer(database, request.headers),
  });
}
