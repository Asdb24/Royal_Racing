import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { invoices, payments, raceDays, seats, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdSeats } from '@/modules/booking';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { settlePayment } from '@/modules/payments';
import { handleInvoicePdfRequest } from './invoice-pdf-response';

async function readPdfText(pdfBytes: Uint8Array): Promise<string> {
  const loadingTask = pdfjs.getDocument({ data: pdfBytes, useSystemFonts: false, verbosity: 0 });
  const doc = await loadingTask.promise;
  try {
    const parts: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const tc = await (await doc.getPage(p)).getTextContent();
      for (const item of tc.items) {
        if ('str' in item && item.str.trim().length > 0) parts.push(item.str);
      }
    }
    return parts.join('\n');
  } finally {
    await loadingTask.destroy();
  }
}

const VERIFY_SECRET = 'inv-route-verify-secret-0123456789ab';
let db: Db;
let invoiceNumber: string;

beforeEach(async () => {
  db = await createTestDb();
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', nameJa: '東京競馬場', country: 'JP', region: 'Tokyo',
    timezone: 'Asia/Tokyo', lat: 35.66, lng: 139.48, surface: ['turf'],
    direction: 'left', disciplines: ['gallop'], organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish',
  }).returning();
  const [seat] = await db.insert(seats).values({ standId: stand!.id, block: 1, row: 'E', number: 8, type: 'standard' }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-2027-05-30', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(Date.now() + 10 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await db.execute(sql`INSERT INTO race_day_stands (race_day_id, stand_id, venue_id, price_minor, currency) VALUES (${day!.id}, ${stand!.id}, ${venue!.id}, 3300, 'JPY')`);
  await db.insert(users).values([
    { id: 'owner', name: 'Owner', email: 'owner@example.com', emailVerified: true },
    { id: 'other', name: 'Other', email: 'other@example.com', emailVerified: true },
    { id: 'admin', name: 'Admin', email: 'admin@example.com', emailVerified: true, role: 'admin' },
  ]);
  const h = await holdSeats(db, { userId: 'owner', raceDayId: day!.id, seatIds: [seat!.id], locale: 'en' });
  if (!h.ok) throw new Error('hold failed');
  await db.insert(payments).values({ orderId: h.value.orderId, gateway: 'simulator', gatewayRef: 'inv_1', amountMinor: 3300, currency: 'JPY', status: 'open' });
  await settlePayment(db, {
    gateway: 'simulator', eventId: 'inv_e1', gatewayRef: 'inv_1', type: 'succeeded',
    amountMinor: 3300, currency: 'JPY', chargeRef: 'ch_inv_1', paidAt: new Date('2026-12-28T07:32:00Z'),
  });
  invoiceNumber = (await db.select().from(invoices))[0]!.number;
});

describe('GET /api/invoices/[number]', () => {
  it('returns identical 404 for another user and nonexistent invoice', async () => {
    const other = { id: 'other', name: 'Other', email: 'other@example.com', emailVerified: true, role: 'customer' as const, locale: 'en' as const };
    const rOther = await handleInvoicePdfRequest(
      new Request(`http://localhost/api/invoices/${invoiceNumber}?locale=en`),
      { number: invoiceNumber },
      { db, viewer: other, verifyBaseUrl: 'http://localhost:3000', verifySecret: VERIFY_SECRET },
    );
    const rMissing = await handleInvoicePdfRequest(
      new Request('http://localhost/api/invoices/RR-2026-999999?locale=en'),
      { number: 'RR-2026-999999' },
      { db, viewer: other, verifyBaseUrl: 'http://localhost:3000', verifySecret: VERIFY_SECRET },
    );
    expect(rOther.status).toBe(404);
    expect(rMissing.status).toBe(404);
    expect(await rOther.text()).toBe(await rMissing.text());
    expect(rOther.headers.get('cache-control')).toBe('private, no-store');
  });

  it('rejects invalid locale with 400 and streams localized PDF for owner and admin', async () => {
    const owner = { id: 'owner', name: 'Owner', email: 'owner@example.com', emailVerified: true, role: 'customer' as const, locale: 'en' as const };
    const admin = { id: 'admin', name: 'Admin', email: 'admin@example.com', emailVerified: true, role: 'admin' as const, locale: 'ja' as const };

    const bad = await handleInvoicePdfRequest(
      new Request(`http://localhost/api/invoices/${invoiceNumber}?locale=xx`),
      { number: invoiceNumber },
      { db, viewer: owner, verifyBaseUrl: 'http://localhost:3000', verifySecret: VERIFY_SECRET },
    );
    expect(bad.status).toBe(400);

    const jaRes = await handleInvoicePdfRequest(
      new Request(`http://localhost/api/invoices/${invoiceNumber}?locale=ja`),
      { number: invoiceNumber },
      { db, viewer: admin, verifyBaseUrl: 'http://localhost:3000', verifySecret: VERIFY_SECRET },
    );
    expect(jaRes.status).toBe(200);
    expect(jaRes.headers.get('content-type')).toBe('application/pdf');
    expect(jaRes.headers.get('cache-control')).toBe('private, no-store');
    expect(jaRes.headers.get('content-disposition')).toBe(`attachment; filename="RoyalRacing-${invoiceNumber}.pdf"`);

    const pdfBytes = new Uint8Array(await jaRes.arrayBuffer());
    const text = await readPdfText(pdfBytes);
    expect(text).toContain(invoiceNumber);
    expect(text).toContain('¥3,300');
  });
});
