import { and, eq, inArray, or, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, races } from '@/db/schema';
import { resolveRaceDayDateStatus, type DateStatus } from './date-status';

const PROJECT_BATCH_SIZE = 250;
const TERMINAL_DAY_STATUSES = new Set<string>(['cancelled', 'closed', 'finished']);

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

type ExistingTargetDay = {
  id: number;
  slug: string;
  venueId: number;
  onDate: string;
  firstRaceAt: Date;
  timeEstimated: boolean;
  status: 'draft' | 'on_sale' | 'closed' | 'finished' | 'cancelled';
  dateStatus: 'confirmed' | 'tentative';
};

export function chunks<T>(items: readonly T[], size = PROJECT_BATCH_SIZE): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

export function projectedStartsAtSql(targetDate: string, srcStartsAt: Date, timezone: string) {
  return sql`(${targetDate}::date + (${srcStartsAt.toISOString()}::timestamptz AT TIME ZONE ${timezone})::time) AT TIME ZONE ${timezone}`;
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

async function loadExistingTargetDays(db: Db, dayEntries: readonly DayEntry[]): Promise<Map<string, ExistingTargetDay>> {
  const byKey = new Map<string, ExistingTargetDay>();
  const cols = {
    id: raceDays.id, slug: raceDays.slug, venueId: raceDays.venueId, onDate: raceDays.onDate,
    firstRaceAt: raceDays.firstRaceAt, timeEstimated: raceDays.timeEstimated, status: raceDays.status, dateStatus: raceDays.dateStatus,
  };
  for (const batch of chunks(dayEntries)) {
    const slugs = batch.map(([, meta]) => `${meta.venueSlug}-${meta.targetDate}`);
    const conds = batch.map(([, m]) => and(eq(raceDays.venueId, m.venueId), eq(raceDays.onDate, m.targetDate)));
    const rows = await db.select(cols).from(raceDays).where(or(inArray(raceDays.slug, slugs), ...conds));
    for (const row of rows) byKey.set(`${row.venueId}|${row.onDate}`, row);
  }
  return byKey;
}

async function loadExistingRaceStatusesByDay(
  db: Db,
  dayIds: readonly number[],
): Promise<Map<number, DateStatus[]>> {
  const byDay = new Map<number, DateStatus[]>();
  for (const batch of chunks(dayIds)) {
    const rows = await db
      .select({ raceDayId: races.raceDayId, dateStatus: races.dateStatus })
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

async function reconcileExistingTargetDay(
  db: Db,
  existing: ExistingTargetDay,
  meta: DayMeta,
  existingStatuses: readonly DateStatus[],
  warnings: string[],
): Promise<void> {
  let earliestProjected: { slug: string; ts: Date } | null = null;
  if (meta.srcStarts.length > 0) {
    const candidates = meta.srcStarts.map(
      (s) => sql`(${s.slug}::text, ${projectedStartsAtSql(meta.targetDate, s.startsAt, meta.timezone)})`,
    );
    const res = await db.execute(sql`
      SELECT v.slug, v.ts FROM (VALUES ${sql.join(candidates, sql`, `)}) AS v(slug, ts)
      ORDER BY v.ts ASC, v.slug ASC LIMIT 1
    `);
    const row = (res as unknown as { rows: Array<{ slug: string; ts: string | Date }> }).rows[0];
    if (row) earliestProjected = { slug: row.slug, ts: new Date(row.ts) };
  }

  const nextDateStatus = resolveRaceDayDateStatus([...existingStatuses, 'tentative']);

  if (!existing.timeEstimated) {
    if (existing.dateStatus !== nextDateStatus) {
      await db.update(raceDays).set({ dateStatus: nextDateStatus }).where(eq(raceDays.id, existing.id));
    }
    if (earliestProjected && earliestProjected.ts.getTime() < existing.firstRaceAt.getTime()) {
      const msg =
        `Warning: ${existing.slug} has confirmed first_race_at ${existing.firstRaceAt.toISOString()} ` +
        `which is later than projected race ${earliestProjected.slug} (${earliestProjected.ts.toISOString()}); keeping confirmed time.`;
      warnings.push(msg);
      console.warn(msg);
    }
    return;
  }

  const shouldMoveEarlier =
    earliestProjected !== null && earliestProjected.ts.getTime() < existing.firstRaceAt.getTime();
  if (shouldMoveEarlier || existing.dateStatus !== nextDateStatus) {
    await db
      .update(raceDays)
      .set({
        dateStatus: nextDateStatus,
        ...(shouldMoveEarlier ? { firstRaceAt: earliestProjected!.ts } : {}),
      })
      .where(eq(raceDays.id, existing.id));
  }
}

async function reconcileExistingTargetDays(
  db: Db,
  existingByKey: ReadonlyMap<string, ExistingTargetDay>,
  dayEntries: readonly DayEntry[],
  warnings: string[],
): Promise<void> {
  if (existingByKey.size === 0) return;
  const existingStatusesByDay = await loadExistingRaceStatusesByDay(
    db,
    [...existingByKey.values()].map((row) => row.id),
  );
  const metaByKey = new Map(dayEntries);
  for (const [key, existing] of existingByKey) {
    await reconcileExistingTargetDay(
      db,
      existing,
      metaByKey.get(key)!,
      existingStatusesByDay.get(existing.id) ?? [],
      warnings,
    );
  }
}

export async function upsertTargetRaceDays(
  db: Db,
  dayEntries: readonly DayEntry[],
  warnings: string[],
): Promise<Map<string, number>> {
  const existingByKey = await loadExistingTargetDays(db, dayEntries);
  const toInsert = dayEntries.filter(([key]) => !existingByKey.has(key));
  const activeExisting = new Map<string, ExistingTargetDay>();
  const skippedKeys = new Set<string>();
  const targetDayIdByKey = new Map<string, number>();
  for (const [key, existing] of existingByKey) {
    if (TERMINAL_DAY_STATUSES.has(existing.status)) {
      skippedKeys.add(key);
      warnings.push(
        `Warning: ${existing.slug} has terminal status "${existing.status}"; skipping projected races and keeping day unchanged.`,
      );
      continue;
    }
    activeExisting.set(key, existing);
    targetDayIdByKey.set(key, existing.id);
  }

  for (const batch of chunks(toInsert)) {
    await db
      .insert(raceDays)
      .values(
        batch.map(([, meta]) => {
          const defaultTime = meta.country === 'JP' ? '10:00' : '11:00';
          const candidates = [
            sql`(${meta.targetDate}::date + ${defaultTime}::time) AT TIME ZONE ${meta.timezone}`,
            ...meta.srcStarts.map((s) => projectedStartsAtSql(meta.targetDate, s.startsAt, meta.timezone)),
          ];
          const firstRaceAt = candidates.length === 1 ? candidates[0]! : sql`LEAST(${sql.join(candidates, sql`, `)})`;
          return {
            slug: `${meta.venueSlug}-${meta.targetDate}`, venueId: meta.venueId, onDate: meta.targetDate,
            firstRaceAt, timeEstimated: true, status: 'on_sale' as const, dateStatus: resolveRaceDayDateStatus(['tentative']),
          };
        }),
      )
      .onConflictDoNothing();
  }

  await reconcileExistingTargetDays(db, activeExisting, dayEntries, warnings);

  const unresolved = dayEntries.filter(([key]) => !targetDayIdByKey.has(key) && !skippedKeys.has(key));
  if (unresolved.length > 0) {
    const insertedByKey = await loadExistingTargetDays(db, unresolved);
    for (const [key, row] of insertedByKey) {
      if (!TERMINAL_DAY_STATUSES.has(row.status)) targetDayIdByKey.set(key, row.id);
    }
  }
  return targetDayIdByKey;
}

export async function copyStandPrices(
  db: Db,
  dayEntries: readonly DayEntry[],
  targetDayIdByKey: ReadonlyMap<string, number>,
  pricesBySrcDay: ReadonlyMap<number, readonly StandPriceRow[]>,
): Promise<void> {
  const standValues: StandPriceRow[] = [];
  for (const [key, meta] of dayEntries) {
    const resolvedDayId = targetDayIdByKey.get(key)!;
    const seenStandIds = new Set<number>();
    for (const srcDayId of meta.srcDayIds) {
      for (const p of pricesBySrcDay.get(srcDayId) ?? []) {
        if (!seenStandIds.has(p.standId)) {
          seenStandIds.add(p.standId);
          standValues.push({ raceDayId: resolvedDayId, standId: p.standId, venueId: meta.venueId, priceMinor: p.priceMinor, currency: p.currency });
        }
      }
    }
  }
  for (const batch of chunks(standValues)) {
    await db.insert(raceDayStands).values(batch).onConflictDoNothing();
  }
}
