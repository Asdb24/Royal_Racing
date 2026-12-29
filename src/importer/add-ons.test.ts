import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { addOns, orderAddOns, orders, raceDayAddOns, raceDays, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { projectSeason } from '@/modules/race-days';
import { importAll } from './plan';

const DATA_DIR = path.resolve(import.meta.dirname, '../../data');
const tempDirs: string[] = [];

function makeTempDir(csv: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-addons-'));
  tempDirs.push(dir);
  fs.writeFileSync(path.join(dir, 'add-ons.csv'), csv, 'utf8');
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('Item 9: race_day_add_ons import and idempotency', () => {
  it('imports Royal Racing demo add-ons for every race day and is idempotent on re-import', async () => {
    const db = await createTestDb();
    expect((await importAll(db, DATA_DIR, { write: true })).ok).toBe(true);
    const [allDays, allAddOns, allDayAddOns] = await Promise.all([
      db.select({ id: raceDays.id }).from(raceDays),
      db.select().from(addOns),
      db.select().from(raceDayAddOns),
    ]);
    expect(allAddOns.length).toBeGreaterThanOrEqual(3);
    expect(allAddOns.every((a) => /demo|デモ|mẫu/i.test(`${a.nameEn} ${a.nameJa} ${a.nameVi}`))).toBe(true);
    expect(allDayAddOns.length).toBe(allDays.length * allAddOns.length);

    for (const write of [false, true]) {
      const report = await importAll(db, DATA_DIR, { write });
      expect(report.ok).toBe(true);
      expect(report.files.every((f) => f.added === 0 && f.changed === 0 && f.missing.length === 0)).toBe(true);
    }
  });

  it('rejects invalid add-ons.csv rows during validation', async () => {
    const header = 'slug,kind,name_en,name_ja,name_vi,price_usd_minor,price_jpy_minor,capacity';
    const db = await createTestDb();
    const cases = [
      `${header}\nbad-kind,vip,Bad,ダメ,Sai,1000,1000,10`,
      `${header}\nneg-cap,parking,Demo Parking,デモ駐車,Gửi xe mẫu,1000,1000,-1`,
      `${header}\ndup,parking,Demo Parking,デモ駐車,Gửi xe mẫu,1000,1000,10\ndup,meal,Demo Meal,デモ食事,Suất ăn mẫu,2000,2000,10`,
    ];
    for (const csv of cases) {
      await expect(importAll(db, makeTempDir(csv), { write: false })).rejects.toThrow();
    }
  });
});

describe('Item 9: preserving sold add-ons and season projection', () => {
  it('does not overwrite existing race_day_add_ons rows or sold order_add_ons on re-import', async () => {
    const db = await createTestDb();
    await importAll(db, DATA_DIR, { write: true });
    const [dayAddOn] = await db.select().from(raceDayAddOns).limit(1);
    await db.update(raceDayAddOns).set({ capacity: 55, priceMinor: 9999 }).where(eq(raceDayAddOns.id, dayAddOn!.id));
    const [user] = await db.insert(users).values({ id: 'user-addon-1', email: 'addon-buyer@example.com', name: 'Buyer', role: 'customer' }).returning();
    const [order] = await db.insert(orders).values({
      code: 'RRADD23456', userId: user!.id, raceDayId: dayAddOn!.raceDayId, status: 'paid',
      currency: dayAddOn!.currency, totalMinor: 19998, taxRateBps: 1000, locale: 'ja', expiresAt: new Date('2027-05-30T00:00:00Z'),
    }).returning();
    await db.insert(orderAddOns).values({
      orderId: order!.id, raceDayAddOnId: dayAddOn!.id, quantity: 2, unitMinor: 9999, currency: dayAddOn!.currency,
    });
    expect((await importAll(db, DATA_DIR, { write: true })).ok).toBe(true);
    const [afterRow] = await db.select().from(raceDayAddOns).where(eq(raceDayAddOns.id, dayAddOn!.id));
    const [afterOrderAddOn] = await db.select().from(orderAddOns).where(eq(orderAddOns.orderId, order!.id));
    expect(afterRow?.capacity).toBe(55);
    expect(afterRow?.priceMinor).toBe(9999);
    expect(afterOrderAddOn?.quantity).toBe(2);
  });

  it('copies race_day_add_ons when projecting a new season', async () => {
    const db = await createTestDb();
    await importAll(db, DATA_DIR, { write: true });
    const beforeCount = (await db.select({ id: raceDayAddOns.id }).from(raceDayAddOns)).length;
    expect((await projectSeason(db, 2027, 2028)).created).toBeGreaterThan(0);
    const [allDays, allAddOns, afterRows] = await Promise.all([
      db.select({ id: raceDays.id }).from(raceDays),
      db.select({ id: addOns.id }).from(addOns),
      db.select({ id: raceDayAddOns.id }).from(raceDayAddOns),
    ]);
    expect(afterRows.length).toBeGreaterThan(beforeCount);
    expect(afterRows.length).toBe(allDays.length * allAddOns.length);
  });
});
