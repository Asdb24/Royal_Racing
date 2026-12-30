import type { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getViewer } from '@/modules/identity';
import { handleDetailResaleResponse } from './item-response';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await context.params;
  const database = db();
  const viewer = await getViewer(database, request.headers);
  return handleDetailResaleResponse(id, { db: database, viewer });
}
