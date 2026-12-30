import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orderItems, orders, payments, raceDays, seats, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { importAll } from './plan';
import { RACES_HEADER, VENUES_HEADER, writeFixtureFile } from './test-fixtures';

const NOW = new Date('2027-01-01T00:00:00Z');
const DAY = 'tokyo-2027-05-30';

let db: Db;
let dir: string;

function writeVenues(tokyoStatus: 'active' | 'closed'): void {
  const venue = (slug: string, status: string) =>
    `${slug},${slug},,JP,Tokyo,Asia/Tokyo,35.662,139.485,dirt;turf,left,gallop,JRA,${status},2083,https://jra.jp/${slug}`;
  writeFixtureFile(dir, 'venues.csv', `${[VENUES_HEADER, venue('tokyo', tokyoStatus), venue('nakayama', 'active')].join('\n')}\n`);
}

/** Both races are run on the same day at Tokyo unless a test says otherwise. */
function writeRaces({ derby = 'tokyo,2027-05-30', undercard = 'tokyo,2027-05-30' } = {}): void {
  const race = (slug: string, where: string, grade: string) =>
    `${slug},${slug},,${where},confirmed,${grade},,turf,2400,false,15:40,https://jra.jp/${slug}`;
  const rows = [RACES_HEADER, race('derby', derby, 'G1'), race('undercard', undercard, 'G3')];
  writeFixtureFile(dir, 'seasons/2027/jra-graded.csv', `${rows.join('\n')}\n`);
}

const run = (write = true) => importAll(db, dir, { write, now: NOW });

async function statusOfDay(): Promise<string | undefined> {
  const [day] = await db.select({ status: raceDays.status }).from(raceDays).where(eq(raceDays.slug, DAY));
  return day?.status;
}

async function addOrder(
  status: 'pending' | 'paid' | 'partially_refunded' | 'expired',
  opts: {
    code?: string;
    daySlug?: string;
    paymentStatus?: 'open' | 'expired' | 'declined';
    itemDaySlug?: string;
  } = {},
): Promise<void> {
  const daySlug = opts.daySlug ?? DAY;
  const [day] = await db.select({ id: raceDays.id, venueId: raceDays.venueId }).from(raceDays).where(eq(raceDays.slug, daySlug));
  await db.insert(users).values({ id: 'buyer', email: 'buyer@example.com', name: 'Buyer', role: 'customer' }).onConflictDoNothing();
  const [order] = await db.insert(orders).values({
    code: opts.code ?? 'RRMQVE2345', userId: 'buyer', raceDayId: day!.id, status, currency: 'JPY', totalMinor: 4000, locale: 'en', expiresAt: NOW,
  }).returning({ id: orders.id });
  if (opts.paymentStatus) {
    await db.insert(payments).values({
      orderId: order!.id,
      gateway: 'simulator',
      gatewayRef: `ref-${opts.code ?? 'RRMQVE2345'}`,
      amountMinor: 4000,
      currency: 'JPY',
      status: opts.paymentStatus,
    });
  }
  if (opts.itemDaySlug) {
    const [itemDay] = await db.select({ id: raceDays.id, venueId: raceDays.venueId }).from(raceDays).where(eq(raceDays.slug, opts.itemDaySlug));
    const [stand] = await db.select({ id: stands.id }).from(stands).where(eq(stands.venueId, itemDay!.venueId)).limit(1);
    const [seat] = await db.select({ id: seats.id }).from(seats).where(eq(seats.standId, stand!.id)).limit(1);
    await db.insert(orderItems).values({
      orderId: order!.id, raceDayId: itemDay!.id, seatId: seat!.id, standId: stand!.id, priceMinor: 4000, currency: 'JPY',
    });
  }
}

beforeEach(async () => {
  db = await createTestDb();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-move-'));
  writeVenues('active');
  writeRaces();
  await run();
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('moving races off a race day with sales', () => {
  it.each(['pending', 'paid'] as const)('refuses while the day has a %s order, in a check and in an import', async (status) => {
    await addOrder(status);
    writeRaces({ derby: 'tokyo,2027-05-31', undercard: 'tokyo,2027-05-31' });
    for (const write of [false, true]) {
      await expect(run(write)).rejects.toThrow(/jra-graded\.csv dòng 2: .*"derby".*tokyo-2027-05-30/);
    }
    expect(await statusOfDay()).toBe('on_sale');
  });

  it('refuses to take only the main race away from ticket holders', async () => {
    await addOrder('paid');
    writeRaces({ derby: 'tokyo,2027-05-31' });
    await expect(run()).rejects.toThrow(/"derby"/);
  });

  it('refuses to move the races away in the import that closes the racecourse', async () => {
    await addOrder('paid');
    writeVenues('closed');
    writeRaces({ derby: 'nakayama,2027-05-30', undercard: 'nakayama,2027-05-30' });
    await expect(run()).rejects.toThrow(/tokyo-2027-05-30/);
    expect((await db.select().from(venues).where(eq(venues.slug, 'tokyo')))[0]?.status).toBe('active');
  });

  it('still imports other changes, and moves races when only an expired order is left', async () => {
    await addOrder('expired');
    writeRaces({ derby: 'tokyo,2027-05-31' });
    expect((await run()).ok).toBe(true);
    expect(await statusOfDay()).toBe('on_sale');
  });

  it('refuses when an expired order still has an open payment, in a check and in an import', async () => {
    await addOrder('expired', { paymentStatus: 'open' });
    writeRaces({ derby: 'tokyo,2027-05-31', undercard: 'tokyo,2027-05-31' });
    for (const write of [false, true]) {
      await expect(run(write)).rejects.toThrow(/tokyo-2027-05-30/);
    }
    expect(await statusOfDay()).toBe('on_sale');
  });

  it.each(['expired', 'declined'] as const)(
    'allows moving races when an expired order has a %s payment',
    async (paymentStatus) => {
      await addOrder('expired', { paymentStatus });
      writeRaces({ derby: 'tokyo,2027-05-31' });
      expect((await run()).ok).toBe(true);
    },
  );

  it('refuses moving races off a secondary race day referenced only via order_items on an expired order with an open payment', async () => {
    writeRaces({ derby: 'tokyo,2027-05-30', undercard: 'nakayama,2027-06-06' });
    await run();
    await addOrder('expired', {
      code: 'RRMQVE2346',
      daySlug: 'nakayama-2027-06-06',
      itemDaySlug: DAY,
      paymentStatus: 'open',
    });
    writeRaces({ derby: 'tokyo,2027-05-31', undercard: 'nakayama,2027-06-06' });
    for (const write of [false, true]) {
      await expect(run(write)).rejects.toThrow(/tokyo-2027-05-30/);
    }
  });
});

describe('moving races off a secondary day referenced by bundle order items', () => {
  it.each(['pending', 'paid', 'partially_refunded'] as const)(
    'refuses when a secondary race day is referenced only via order_items on a %s order',
    async (status) => {
      writeRaces({ derby: 'tokyo,2027-05-30', undercard: 'nakayama,2027-06-06' });
      await run();
      await addOrder(status, {
        code: 'RRMQVE2347',
        daySlug: 'nakayama-2027-06-06',
        itemDaySlug: DAY,
      });
      writeRaces({ derby: 'tokyo,2027-05-31', undercard: 'nakayama,2027-06-06' });
      for (const write of [false, true]) {
        await expect(run(write)).rejects.toThrow(/tokyo-2027-05-30/);
      }
    },
  );
});

describe('closing a racecourse before a day whose sales have closed', () => {
  it('refuses, because the races are still to be run', async () => {
    await db.update(raceDays).set({ status: 'closed' }).where(eq(raceDays.slug, DAY));
    writeVenues('closed');
    fs.rmSync(path.join(dir, 'seasons/2027/jra-graded.csv'));
    await expect(run()).rejects.toThrow(/"tokyo" sang closed khi còn 1 ngày đua/);
  });
});
