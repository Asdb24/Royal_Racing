import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orderItems, orders, payments, raceDays, seats, settings, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { issueInvoice } from './index';
import { DEFAULT_SELLER_INFO, loadSellerInfo } from './snapshot-builder';

const UNIFIED_ADDRESS = {
  en: '2-14-8 Demo-cho, Chiyoda-ku, Tokyo 100-0000, Japan',
  ja: '〒100-0000 東京都千代田区デモ町2-14-8',
  vi: '2-14-8 Demo-cho, Quận Chiyoda, Tokyo 100-0000, Nhật Bản',
};

const OLD_ADDRESS = {
  en: '123 Demo Trackside Ave, Louisville, KY 40208, USA',
  ja: '東京都府中市デモ1-1-1（架空住所）',
  vi: '123 Đường Demo, Quận Hoàn Kiếm, Hà Nội',
};

async function setSellerAddress(db: Db, address: typeof UNIFIED_ADDRESS) {
  await db
    .update(settings)
    .set({ value: { name: DEFAULT_SELLER_INFO.name, address, supportEmail: DEFAULT_SELLER_INFO.supportEmail } })
    .where(eq(settings.key, 'seller_info'));
}

async function seedTwoPaidOrders(db: Db) {
  const [user] = await db.insert(users).values({ id: 'user-addr-1', email: 'buyer-addr@example.com', name: 'Buyer Addr', role: 'customer' }).returning();
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo-addr', nameEn: 'Tokyo', nameJa: '東京', country: 'JP', organiser: 'JRA',
    region: 'Tokyo', timezone: 'Asia/Tokyo', lat: 35.6629, lng: 139.4847, direction: 'left',
    surface: ['turf'], status: 'active', sourceUrl: 'https://www.jra.go.jp/facilities/race/tokyo/', disciplines: ['gallop'],
  }).returning();
  const [day] = await db.insert(raceDays).values({
    slug: 'tokyo-addr-2027-05-30', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date('2027-05-30T01:00:00Z'), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  const [order1, order2] = await db.insert(orders).values([
    { code: 'RRADDR2345', userId: user!.id, raceDayId: day!.id, status: 'paid', currency: 'JPY', totalMinor: 5000, taxRateBps: 1000, locale: 'ja', expiresAt: new Date('2027-05-30T00:00:00Z') },
    { code: 'RRADDR2346', userId: user!.id, raceDayId: day!.id, status: 'paid', currency: 'JPY', totalMinor: 5000, taxRateBps: 1000, locale: 'ja', expiresAt: new Date('2027-05-30T00:00:00Z') },
  ]).returning();
  const [stand] = await db.insert(stands).values({ venueId: venue!.id, code: 'main', kind: 'reserved', capacity: 2, trackView: 'main' }).returning();
  const [seat1, seat2] = await db.insert(seats).values([
    { standId: stand!.id, block: 1, row: 'A', number: 1, type: 'standard' },
    { standId: stand!.id, block: 1, row: 'A', number: 2, type: 'standard' },
  ]).returning();
  await db.insert(orderItems).values([
    { orderId: order1!.id, raceDayId: day!.id, standId: stand!.id, seatId: seat1!.id, priceMinor: 5000, currency: 'JPY' },
    { orderId: order2!.id, raceDayId: day!.id, standId: stand!.id, seatId: seat2!.id, priceMinor: 5000, currency: 'JPY' },
  ]);
  await db.insert(payments).values([
    { orderId: order1!.id, gateway: 'simulator', gatewayRef: 'sim_addr_1', amountMinor: 5000, currency: 'JPY', status: 'succeeded', paidAt: new Date('2026-12-28T00:00:00Z') },
    { orderId: order2!.id, gateway: 'simulator', gatewayRef: 'sim_addr_2', amountMinor: 5000, currency: 'JPY', status: 'succeeded', paidAt: new Date('2026-12-28T01:00:00Z') },
  ]);
  return { order1: order1!, order2: order2! };
}

describe('Item 6: unified invoice seller address', () => {
  it('seeds settings.seller_info with the single unified demo address across all 3 writings', async () => {
    const db = await createTestDb();
    expect((await loadSellerInfo(db)).address).toEqual(UNIFIED_ADDRESS);
  });

  it('uses the same unified demo address in DEFAULT_SELLER_INFO fallback', () => {
    expect(DEFAULT_SELLER_INFO.address).toEqual(UNIFIED_ADDRESS);
  });

  it('preserves already-issued invoice snapshots when settings.seller_info changes', async () => {
    const db = await createTestDb();
    await setSellerAddress(db as Db, OLD_ADDRESS);
    const { order1, order2 } = await seedTwoPaidOrders(db as Db);
    const before = await issueInvoice(db, order1.id);
    expect(before.snapshot.seller.address).toEqual(OLD_ADDRESS);

    await setSellerAddress(db as Db, UNIFIED_ADDRESS);
    const after = await issueInvoice(db, order2.id);
    expect(before.snapshot.seller.address).toEqual(OLD_ADDRESS);
    expect(after.snapshot.seller.address).toEqual(UNIFIED_ADDRESS);
  });
});
