import { inArray } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDayAddOns } from '@/db/schema';
import { chunks, type DayEntry } from './project-days';

interface SrcDayAddOn {
  addOnId: number;
  priceMinor: number;
  currency: 'USD' | 'JPY';
  capacity: number;
}

export async function loadAddOnsBySrcDay(
  db: Db,
  srcDayIds: readonly number[],
): Promise<Map<number, SrcDayAddOn[]>> {
  const byDay = new Map<number, SrcDayAddOn[]>();
  for (const batch of chunks(srcDayIds, 1000)) {
    const rows = await db
      .select({
        raceDayId: raceDayAddOns.raceDayId,
        addOnId: raceDayAddOns.addOnId,
        priceMinor: raceDayAddOns.priceMinor,
        currency: raceDayAddOns.currency,
        capacity: raceDayAddOns.capacity,
      })
      .from(raceDayAddOns)
      .where(inArray(raceDayAddOns.raceDayId, batch));
    for (const row of rows) {
      const list = byDay.get(row.raceDayId) ?? [];
      list.push({
        addOnId: row.addOnId,
        priceMinor: row.priceMinor,
        currency: row.currency,
        capacity: row.capacity,
      });
      byDay.set(row.raceDayId, list);
    }
  }
  return byDay;
}

export async function copyRaceDayAddOns(
  db: Db,
  dayEntries: readonly DayEntry[],
  targetDayIdByKey: ReadonlyMap<string, number>,
  addOnsBySrcDay: ReadonlyMap<number, SrcDayAddOn[]>,
): Promise<void> {
  const values: Array<{
    raceDayId: number;
    addOnId: number;
    priceMinor: number;
    currency: 'USD' | 'JPY';
    capacity: number;
  }> = [];

  for (const [key, meta] of dayEntries) {
    const targetDayId = targetDayIdByKey.get(key);
    if (!targetDayId) continue;
    const seenAddOns = new Set<number>();
    for (const srcDayId of meta.srcDayIds) {
      const rows = addOnsBySrcDay.get(srcDayId) ?? [];
      for (const row of rows) {
        if (seenAddOns.has(row.addOnId)) continue;
        seenAddOns.add(row.addOnId);
        values.push({
          raceDayId: targetDayId,
          addOnId: row.addOnId,
          priceMinor: row.priceMinor,
          currency: row.currency,
          capacity: row.capacity,
        });
      }
    }
  }

  for (const batch of chunks(values, 500)) {
    await db.insert(raceDayAddOns).values(batch).onConflictDoNothing();
  }
}
