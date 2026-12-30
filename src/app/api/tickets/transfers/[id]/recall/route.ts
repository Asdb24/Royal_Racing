import type { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getViewer } from '@/modules/identity';
import { handleRecallTransferRequest } from './recall-response';

export const dynamic = 'force-dynamic';

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params;
  const database = db();
  return handleRecallTransferRequest(request, { id }, {
    db: database,
    viewer: await getViewer(database, request.headers),
  });
}
