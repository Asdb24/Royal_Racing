import type { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { env } from '@/env';
import { getViewer } from '@/modules/identity';
import { handleInvoicePdfRequest } from './invoice-pdf-response';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  context: { params: Promise<{ number: string }> },
): Promise<NextResponse> {
  const { number } = await context.params;
  const database = db();
  const config = env();
  const viewer = await getViewer(database, request.headers);
  return handleInvoicePdfRequest(
    request,
    { number },
    {
      db: database,
      viewer,
      verifyBaseUrl: config.SITE_URL,
      verifySecret: config.TICKET_SECRET,
    },
  );
}
