import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { invoices } from '@/db/schema';
import { formatInvoiceMoney, renderInvoicePdf, type Locale } from '@/modules/invoicing';
import { isSuppressedDemoEmail } from './guard';
import { resaleSoldMail } from './resale-mails';
import type { MailAttachment, Mailer } from './templates';

export interface ResaleMailHandlerDeps {
  db: Db;
  mailer: Mailer;
  siteUrl: string;
  verifySecret: string;
}

const localeUrl = (siteUrl: string, locale: Locale, pathname: string) =>
  `${siteUrl.replace(/\/+$/, '')}${locale === 'en' ? '' : `/${locale}`}${pathname}`;

async function loadAdjustmentAttachment(
  deps: ResaleMailHandlerDeps,
  adjustmentId: unknown,
  locale: Locale,
): Promise<{ adjustmentNumber: string | null; attachments: MailAttachment[] }> {
  if (typeof adjustmentId !== 'number' || !Number.isInteger(adjustmentId)) {
    return { adjustmentNumber: null, attachments: [] };
  }
  const [adj] = await deps.db.select().from(invoices).where(eq(invoices.id, adjustmentId));
  if (!adj) return { adjustmentNumber: null, attachments: [] };
  const pdf = await renderInvoicePdf(
    {
      number: adj.number,
      kind: adj.kind,
      originalNumber: adj.snapshot.originalInvoiceNumber ?? null,
      issuedAt: adj.issuedAt,
      snapshot: adj.snapshot,
    },
    locale,
    { verifyBaseUrl: deps.siteUrl, verifySecret: deps.verifySecret },
  );
  return {
    adjustmentNumber: adj.number,
    attachments: [{ filename: `RoyalRacing-${adj.number}.pdf`, content: pdf, contentType: 'application/pdf' }],
  };
}

export async function handleResaleSoldMail(
  deps: ResaleMailHandlerDeps,
  payload: Record<string, unknown>,
): Promise<void> {
  const listingId = Number(payload.listingId);
  if (!Number.isInteger(listingId) || listingId <= 0) return;

  // INNER JOIN users ensures deleted sellers are skipped cleanly without throwing.
  const [row] = await queryRows<{
    seller_name: string; seller_email: string; order_code: string; locale: Locale;
    ticket_code: string; ask_price_minor: number; currency: 'USD' | 'JPY'; is_demo: boolean;
  }>(
    deps.db,
    sql`
      SELECT u.name AS seller_name, u.email AS seller_email, o.code AS order_code, o.locale,
        t.code AS ticket_code, rl.ask_price_minor, rl.currency, rl.is_demo
      FROM resale_listings rl
      INNER JOIN users u ON u.id = rl.seller_user_id
      INNER JOIN orders o ON o.id = rl.seller_order_id
      INNER JOIN tickets t ON t.id = rl.ticket_id
      WHERE rl.id = ${listingId}
    `,
  );
  if (!row || isSuppressedDemoEmail(row.seller_email)) return;

  const { adjustmentNumber, attachments } = await loadAdjustmentAttachment(deps, payload.adjustmentId, row.locale);
  const content = resaleSoldMail(row.locale, {
    name: row.seller_name,
    orderCode: row.order_code,
    ticketCode: row.ticket_code,
    amountFormatted: formatInvoiceMoney(Number(row.ask_price_minor), row.currency, row.locale),
    adjustmentNumber,
    orderUrl: localeUrl(deps.siteUrl, row.locale, `/orders/${row.order_code}`),
    isDemo: Boolean(row.is_demo),
  });
  await deps.mailer.send({ to: row.seller_email, ...content, attachments });
}
