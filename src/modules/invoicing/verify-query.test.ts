import { sql } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { invoices, payments, raceDays, seats, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { holdSeats } from '@/modules/booking';
import { settlePayment } from '@/modules/payments';
import { signInvoiceVerifyToken } from './verify';
import { verifyInvoiceByToken } from './verify-query';

const SECRET = 'verify-query-secret-0123456789abcdef';

afterEach(() => vi.unstubAllEnvs());

describe('verifyInvoiceByToken', () => {
  it('returns public invoice metadata without buyer name or email', async () => {
    const db = await createTestDb();
    const [venue] = await db.insert(venues).values({
      slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
      lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
      organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
    }).returning();
    const [stand] = await db.insert(stands).values({
      venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish',
    }).returning();
    const [seat] = await db.insert(seats).values({ standId: stand!.id, block: 1, row: 'A', number: 1, type: 'standard' }).returning();
    const [day] = await db.insert(raceDays).values({
      slug: 'tokyo-2027-05-30', venueId: venue!.id, onDate: '2027-05-30',
      firstRaceAt: new Date(Date.now() + 10 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed',
    }).returning();
    await db.execute(sql`INSERT INTO race_day_stands (race_day_id, stand_id, venue_id, price_minor, currency) VALUES (${day!.id}, ${stand!.id}, ${venue!.id}, 3300, 'JPY')`);
    await db.insert(users).values({ id: 'u1', name: 'Private Buyer', email: 'secret@example.com', emailVerified: true });

    const h = await holdSeats(db, { userId: 'u1', raceDayId: day!.id, seatIds: [seat!.id], locale: 'en' });
    if (!h.ok) throw new Error('hold failed');
    await db.insert(payments).values({ orderId: h.value.orderId, gateway: 'simulator', gatewayRef: 'v1', amountMinor: 3300, currency: 'JPY', status: 'open' });
    await settlePayment(db, {
      gateway: 'simulator', eventId: 've1', gatewayRef: 'v1', type: 'succeeded',
      amountMinor: 3300, currency: 'JPY', chargeRef: 'ch1', paidAt: new Date('2026-12-28T00:00:00Z'),
    });
    const inv = (await db.select().from(invoices))[0]!;
    const token = signInvoiceVerifyToken(inv.number, SECRET);

    const view = await verifyInvoiceByToken(db, { token, secret: SECRET });
    expect(view).toEqual({
      number: inv.number,
      kind: 'invoice',
      originalNumber: null,
      issuedAt: inv.issuedAt,
      totalMinor: 3300,
      currency: 'JPY',
      status: 'paid',
    });
    const json = JSON.stringify(view);
    expect(json).not.toContain('Private Buyer');
    expect(json).not.toContain('secret@example.com');

    expect(await verifyInvoiceByToken(db, { token: `${token}x`, secret: SECRET })).toBeNull();
    expect(await verifyInvoiceByToken(db, { token: signInvoiceVerifyToken('RR-2026-999999', SECRET), secret: SECRET })).toBeNull();

    // An invoice from the demo can be checked only while the demo is running.
    await db.execute(sql`UPDATE orders SET is_demo = true`);
    vi.stubEnv('DEMO_MODE', 'false');
    expect(await verifyInvoiceByToken(db, { token, secret: SECRET })).toBeNull();
    vi.stubEnv('DEMO_MODE', 'true');
    expect(await verifyInvoiceByToken(db, { token, secret: SECRET })).toEqual(view);
  });
});
