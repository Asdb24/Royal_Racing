import { NextResponse } from 'next/server';
import { z } from 'zod';
import { db, type Db } from '@/db/client';
import { env } from '@/env';
import { getViewer, type Viewer } from '@/modules/identity';
import { getInvoiceForViewer, renderInvoicePdf, type Locale } from '@/modules/invoicing';

export const dynamic = 'force-dynamic';

const localeParamSchema = z.enum(['en', 'ja', 'vi']);

function notFoundResponse(): NextResponse {
  return NextResponse.json(
    { error: 'NOT_FOUND' },
    { status: 404, headers: { 'Cache-Control': 'private, no-store' } },
  );
}

export async function handleInvoicePdfRequest(
  request: Request,
  context: { number: string },
  deps: { db: Db; viewer: Viewer | null; verifyBaseUrl: string; verifySecret: string },
): Promise<NextResponse> {
  if (!deps.viewer) {
    return NextResponse.json(
      { error: 'UNAUTHORIZED' },
      { status: 401, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }
  const url = new URL(request.url);
  const rawLocale = url.searchParams.get('locale');
  let locale: Locale = deps.viewer.locale;
  if (rawLocale !== null && rawLocale !== '') {
    const parsed = localeParamSchema.safeParse(rawLocale);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'INVALID_LOCALE' },
        { status: 400, headers: { 'Cache-Control': 'private, no-store' } },
      );
    }
    locale = parsed.data;
  }

  const invoice = await getInvoiceForViewer(deps.db, {
    number: context.number,
    viewer: { id: deps.viewer.id, role: deps.viewer.role },
  });
  if (!invoice) return notFoundResponse();

  const pdfBytes = await renderInvoicePdf(invoice, locale, {
    verifyBaseUrl: deps.verifyBaseUrl,
    verifySecret: deps.verifySecret,
  });
  return new NextResponse(Buffer.from(pdfBytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="RoyalRacing-${invoice.number}.pdf"`,
      'Cache-Control': 'private, no-store',
    },
  });
}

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
