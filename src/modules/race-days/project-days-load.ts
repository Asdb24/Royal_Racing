import { and, eq, inArray, or } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, races } from '@/db/schema';
import type { DateStatus } from './date-status';

export const PROJECT_BATCH_SIZE = 250;

export type StandPriceRow = {
  raceDayId: number;
  standId: number;
  venueId: number;
  priceMinor: number;
  currency: 'USD' | 'JPY';
};

export type DayMeta = {
  venueId: number;
  venueSlug: string;
  country: 'US' | 'JP';
  timezone: string;
  targetDate: string;
  srcStarts: Array<{ slug: string; startsAt: Date }>;
  srcDayIds: Set<number>;
};

export type DayEntry = [string, DayMeta];

export type ExistingTargetDay = {
  id: number;
  slug: string;
  venueId: number;
  onDate: string;
  firstRaceAt: Date;
  timeEstimated: boolean;
  editedByAdminAt: Date | null;
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  dateStatus: 'confirmed' | 'tentative';
};

export type LoadedTargetDays = {
  byKey: Map<string, ExistingTargetDay>;
  slugCollisions: Map<string, ExistingTargetDay>;
};

export function chunks<T>(items: readonly T[], size = PROJECT_BATCH_SIZE): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

export async function loadPricesBySrcDay(
  db: Db,
  srcDayIds: readonly number[],
): Promise<Map<number, StandPriceRow[]>> {
  const pricesBySrcDay = new Map<number, StandPriceRow[]>();
  for (const batch of chunks(srcDayIds)) {
    const srcPrices = await db
      .select({
        raceDayId: raceDayStands.raceDayId,
        standId: raceDayStands.standId,
        venueId: raceDayStands.venueId,
        priceMinor: raceDayStands.priceMinor,
        currency: raceDayStands.currency,
      })
      .from(raceDayStands)
      .where(inArray(raceDayStands.raceDayId, batch));
    for (const p of srcPrices) {
      const list = pricesBySrcDay.get(p.raceDayId) ?? [];
      list.push(p);
      pricesBySrcDay.set(p.raceDayId, list);
    }
  }
  return pricesBySrcDay;
}

export async function loadExistingTargetDays(
  db: Db,
  dayEntries: readonly DayEntry[],
): Promise<LoadedTargetDays> {
  const byKey = new Map<string, ExistingTargetDay>();
  const slugCollisions = new Map<string, ExistingTargetDay>();
  const cols = {
    id: raceDays.id,
    slug: raceDays.slug,
    venueId: raceDays.venueId,
    onDate: raceDays.onDate,
    firstRaceAt: raceDays.firstRaceAt,
    timeEstimated: raceDays.timeEstimated,
    editedByAdminAt: raceDays.editedByAdminAt,
    status: raceDays.status,
    dateStatus: raceDays.dateStatus,
  };
  for (const batch of chunks(dayEntries)) {
    const requestedKeys = new Set(batch.map(([key]) => key));
    const targetKeyBySlug = new Map(
      batch.map(([key, meta]) => [`${meta.venueSlug}-${meta.targetDate}`, key]),
    );
    const conds = batch.map(([, m]) =>
      and(eq(raceDays.venueId, m.venueId), eq(raceDays.onDate, m.targetDate)),
    );
    const rows = await db
      .select(cols)
      .from(raceDays)
      .where(or(inArray(raceDays.slug, [...targetKeyBySlug.keys()]), ...conds));
    for (const row of rows) {
      const rowKey = `${row.venueId}|${row.onDate}`;
      if (requestedKeys.has(rowKey)) byKey.set(rowKey, row);
      const slugTargetKey = targetKeyBySlug.get(row.slug);
      if (slugTargetKey && slugTargetKey !== rowKey) {
        slugCollisions.set(slugTargetKey, row);
      }
    }
  }
  return { byKey, slugCollisions };
}

export async function loadExistingRaceStatusesByDay(
  db: Db,
  dayIds: readonly number[],
): Promise<Map<number, DateStatus[]>> {
  const byDay = new Map<number, DateStatus[]>();
  for (const batch of chunks(dayIds)) {
    const rows = await db
      .select({
        raceDayId: races.raceDayId,
        dateStatus: races.dateStatus,
      })
      .from(races)
      .where(inArray(races.raceDayId, batch));
    for (const row of rows) {
      const list = byDay.get(row.raceDayId) ?? [];
      list.push(row.dateStatus);
      byDay.set(row.raceDayId, list);
    }
  }
  return byDay;
}
