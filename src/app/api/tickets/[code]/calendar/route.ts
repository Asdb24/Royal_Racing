import type { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { getViewer } from '@/modules/identity';
import { handleTicketCalendarRequest } from './calendar-response';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, context: { params: Promise<{ code: string }> }): Promise<NextResponse> {
  const { code } = await context.params;
  const database = db();
  return handleTicketCalendarRequest(request, { code }, { db: database, viewer: await getViewer(database, request.headers) });
}
