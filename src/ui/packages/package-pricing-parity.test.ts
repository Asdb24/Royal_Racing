import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { invoices, raceDayStands, raceDays, seats, stands, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { buildStandSeats, holdPackageSeats } from '@/modules/booking';
import { settlePayment } from '@/modules/payments';
import { quotePackageOrderCancel } from '@/modules/tickets';
import {
  changePackageStatus,
  computeDiscountedPriceMinor,
  createPackage,
  getPackageDetail,
  listPackages,
  listPackagesForRaceDay,
  setPackageDays,
} from '@/modules/packages';
import {
  createOnSalePackage,
  dbNow,
  insertOpenPayment,
  seedPackageWorld,
  type PackageTestWorld,
} from '@/modules/packages/package-test-fixtures';

let db: Db;
let fx: PackageTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedPackageWorld(db);
});

async function seedUsdBundleWorld() {
  const now = await dbNow(db);
  const [venue] = await db.insert(venues).values({
    slug: 'churchill-pkg-usd', nameEn: 'Churchill Downs', nameJa: 'チャーチルダウンズ競馬場',
    country: 'US', region: 'Kentucky', timezone: 'America/Kentucky/Louisville', lat: 38.2, lng: -85.77,
    surface: ['dirt'], direction: 'left', disciplines: ['gallop'], organiser: 'US',
    status: 'active', sourceUrl: 'https://kentuckyderby.com',
  }).returning();
  const [mainStand] = await db.insert(stands).values({
    venueId: venue!.id, code: 'main', kind: 'reserved', capacity: 12, covered: true, trackView: 'mid',
  }).returning();
  const insertedSeats = await db.insert(seats).values(
    buildStandSeats({ kind: 'reserved', capacity: 12 }).slice(0, 12).map((s) => ({ standId: mainStand!.id, ...s })),
  ).returning({ id: seats.id, type: seats.type });
  const dayRows = await db.insert(raceDays).values([
    { slug: 'cd-usd-d1', venueId: venue!.id, onDate: '2027-04-30', firstRaceAt: new Date(now.getTime() + 20 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed' },
    { slug: 'cd-usd-d2', venueId: venue!.id, onDate: '2027-05-01', firstRaceAt: new Date(now.getTime() + 21 * 86_400_000), status: 'on_sale', dateStatus: 'confirmed' },
  ]).returning({ id: raceDays.id });
  await db.insert(raceDayStands).values([
    { raceDayId: dayRows[0]!.id, standId: mainStand!.id, venueId: venue!.id, priceMinor: 12_345, currency: 'USD' },
    { raceDayId: dayRows[1]!.id, standId: mainStand!.id, venueId: venue!.id, priceMinor: 23_455, currency: 'USD' },
  ]);
  const created = await createPackage(db, fx.admin, {
    slug: 'parity-usd', venueId: venue!.id, nameEn: 'Derby Weekend', nameJa: 'ダービー週末', nameVi: 'Cuối tuần Derby', discountBps: 1_500,
  });
  if (!created.ok) throw new Error(created.error);
  const withDays = await setPackageDays(db, fx.admin, {
    packageId: created.value.id, expectedVersion: created.value.version, raceDayIds: [dayRows[0]!.id, dayRows[1]!.id],
  });
  if (!withDays.ok) throw new Error(withDays.error);
  const onSale = await changePackageStatus(db, fx.admin, {
    packageId: created.value.id, from: 'draft', to: 'on_sale', expectedVersion: withDays.value.version,
  });
  if (!onSale.ok) throw new Error(onSale.error);
  const seatIds = insertedSeats.filter((s) => s.type === 'standard').slice(0, 2).map((s) => s.id);
  return { packageId: created.value.id, dayId: dayRows[0]!.id, seatIds };
}

async function assertBundlePriceParity(opts: {
  slug: string;
  packageId: number;
  dayId: number;
  seatIds: number[];
  currency: 'JPY' | 'USD';
  locale: 'ja' | 'en';
  dayPrices: [number, number];
  discountBps: number;
  refSuffix: string;
}) {
  const [bannerList, summaryList, detail] = await Promise.all([
    listPackagesForRaceDay(db, opts.dayId),
    listPackages(db),
    getPackageDetail(db, opts.slug),
  ]);
  const banner = bannerList[0]!;
  const summary = summaryList.find((p) => p.slug === opts.slug)!;
  const mainStand = detail!.stands.find((s) => s.code === 'main')!;
  const originalPerSeat = opts.dayPrices[0] + opts.dayPrices[1];
  const expectedPerSeat =
    computeDiscountedPriceMinor(opts.dayPrices[0], opts.discountBps) +
    computeDiscountedPriceMinor(opts.dayPrices[1], opts.discountBps);

  expect(banner.minDiscountedMinor).toBe(expectedPerSeat);
  expect(summary.minPriceMinor).toBe(expectedPerSeat);
  expect(mainStand.totalDiscountedMinor).toBe(expectedPerSeat);
  expect(mainStand.totalOriginalMinor).toBe(originalPerSeat);
  expect(banner.maxSavingsMinor).toBe(originalPerSeat - expectedPerSeat);

  const held = await holdPackageSeats(db, {
    userId: fx.users[0]!, packageId: opts.packageId, seatIds: opts.seatIds, locale: opts.locale,
  });
  expect(held.ok).toBe(true);
  if (!held.ok) return;

  const expectedTotal = expectedPerSeat * opts.seatIds.length;
  expect(held.value.totalMinor).toBe(expectedTotal);
  await insertOpenPayment(db, held.value.orderId, `sim-parity-${opts.refSuffix}`, expectedTotal, opts.currency);
  const settled = await settlePayment(db, {
    gateway: 'simulator', eventId: `evt-parity-${opts.refSuffix}`, gatewayRef: `sim-parity-${opts.refSuffix}`,
    type: 'succeeded', amountMinor: expectedTotal, currency: opts.currency, chargeRef: `ch-parity-${opts.refSuffix}`, paidAt: await dbNow(db),
  });
  expect(settled).toBe('PAID');

  const [invoice] = await db
    .select({ totalMinor: invoices.totalMinor, snapshot: invoices.snapshot })
    .from(invoices)
    .where(eq(invoices.orderId, held.value.orderId));
  expect(invoice?.totalMinor).toBe(expectedTotal);
  const snapshot = invoice?.snapshot as { lines: Array<{ totalMinor: number }> };
  expect(snapshot.lines.reduce((sum, line) => sum + line.totalMinor, 0)).toBe(expectedTotal);

  const quote = await quotePackageOrderCancel(db, { userId: fx.users[0]!, orderCode: held.value.code });
  expect(quote.ok).toBe(true);
  if (quote.ok) {
    expect(quote.value.bps).toBe(10_000);
    expect(quote.value.refundMinor).toBe(expectedTotal);
  }
}

async function testJpyBundlePriceParity() {
  const pkgId = await createOnSalePackage(db, fx.admin, fx, { slug: 'parity-jpy', discountBps: 1_500 });
  await assertBundlePriceParity({
    slug: 'parity-jpy', packageId: pkgId, dayId: fx.dayIds[0], seatIds: [fx.mainSeats[0]!, fx.mainSeats[1]!],
    currency: 'JPY', locale: 'ja', dayPrices: [6_000, 7_000], discountBps: 1_500, refSuffix: '1',
  });
}

async function testUsdBundlePriceParity() {
  const usd = await seedUsdBundleWorld();
  await assertBundlePriceParity({
    slug: 'parity-usd', packageId: usd.packageId, dayId: usd.dayId, seatIds: usd.seatIds,
    currency: 'USD', locale: 'en', dayPrices: [12_345, 23_455], discountBps: 1_500, refSuffix: 'usd-1',
  });
}

describe('bundle price parity across banner, list, detail, hold, invoice, and cancel quote', () => {
  it('agrees to the exact yen for a JPY 2-day 15%-off bundle', testJpyBundlePriceParity);
  it('agrees to the exact cent for a USD 2-day 15%-off bundle', testUsdBundlePriceParity);
});
