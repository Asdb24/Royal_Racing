import { eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands } from '@/db/schema';
import { DEFAULT_RACE_DAY_STATUS } from '@/lib/baseline-defaults';
import type { RefundPolicy } from '@/modules/tickets';
import { resolveRaceDayDateStatus, type DateStatus } from './date-status';
import { loadDefaultRefundPolicy } from './default-refund-policy';
import {
  chunks,
  loadExistingRaceStatusesByDay,
  loadExistingTargetDays,
  loadPricesBySrcDay,
  type DayEntry,
  type DayMeta,
  type ExistingTargetDay,
  type StandPriceRow,
} from './project-days-load';

export {
  chunks,
  loadPricesBySrcDay,
  type DayEntry,
  type DayMeta,
  type StandPriceRow,
};

const TERMINAL_DAY_STATUSES = new Set<string>(['cancelled', 'closed', 'finished']);

export function projectedStartsAtSql(targetDate: string, srcStartsAt: Date, timezone: string) {
  return sql`(${targetDate}::date + (${srcStartsAt.toISOString()}::timestamptz AT TIME ZONE ${timezone})::time) AT TIME ZONE ${timezone}`;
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

  const setByAdmin = existing.editedByAdminAt !== null;
  if (setByAdmin || !existing.timeEstimated) {
    if (!setByAdmin && existing.dateStatus !== nextDateStatus) {
      await db.update(raceDays).set({ dateStatus: nextDateStatus }).where(eq(raceDays.id, existing.id));
    }
    if (earliestProjected && earliestProjected.ts.getTime() < existing.firstRaceAt.getTime()) {
      const source = setByAdmin ? 'set by an admin' : 'confirmed';
      const msg =
        `Warning: ${existing.slug} has a first_race_at ${source}: ${existing.firstRaceAt.toISOString()} ` +
        `which is later than projected race ${earliestProjected.slug} (${earliestProjected.ts.toISOString()}); keeping it.`;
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
  metaByKey: ReadonlyMap<string, DayMeta>,
  warnings: string[],
): Promise<void> {
  if (existingByKey.size === 0) return;
  const existingStatusesByDay = await loadExistingRaceStatusesByDay(
    db,
    [...existingByKey.values()].map((row) => row.id),
  );
  for (const [key, existing] of existingByKey) {
    const meta = metaByKey.get(key);
    if (!meta) continue;
    await reconcileExistingTargetDay(
      db,
      existing,
      meta,
      existingStatusesByDay.get(existing.id) ?? [],
      warnings,
    );
  }
}

function classifyTargetDays(
  existingByKey: ReadonlyMap<string, ExistingTargetDay>,
  slugCollisions: ReadonlyMap<string, ExistingTargetDay>,
  metaByKey: ReadonlyMap<string, DayMeta>,
  warnings: string[],
) {
  const activeExisting = new Map<string, ExistingTargetDay>();
  const skippedKeys = new Set<string>();
  const targetDayIdByKey = new Map<string, number>();

  for (const [key, colliding] of slugCollisions) {
    if (existingByKey.has(key)) continue;
    const meta = metaByKey.get(key);
    if (!meta) continue;
    skippedKeys.add(key);
    warnings.push(
      `Warning: slug collision for ${colliding.slug} ` +
        `(existing on_date ${colliding.onDate}, venue ${colliding.venueId}; ` +
        `target on_date ${meta.targetDate}, venue ${meta.venueId}); skipping projected day.`,
    );
  }
  for (const [key, existing] of existingByKey) {
    if (TERMINAL_DAY_STATUSES.has(existing.status)) {
      skippedKeys.add(key);
      warnings.push(
        `Warning: ${existing.slug} has terminal status "${existing.status}"; ` +
          `skipping projected races and keeping day unchanged.`,
      );
      continue;
    }
    activeExisting.set(key, existing);
    targetDayIdByKey.set(key, existing.id);
  }
  return { activeExisting, skippedKeys, targetDayIdByKey };
}

function buildInsertRaceDayValue(meta: DayMeta, refundPolicy: RefundPolicy) {
  const defaultTime = meta.country === 'JP' ? '10:00' : '11:00';
  const candidates = [
    sql`(${meta.targetDate}::date + ${defaultTime}::time) AT TIME ZONE ${meta.timezone}`,
    ...meta.srcStarts.map((s) =>
      projectedStartsAtSql(meta.targetDate, s.startsAt, meta.timezone),
    ),
  ];
  const firstRaceAt =
    candidates.length === 1
      ? candidates[0]!
      : sql`LEAST(${sql.join(candidates, sql`, `)})`;
  return {
    slug: `${meta.venueSlug}-${meta.targetDate}`,
    venueId: meta.venueId,
    onDate: meta.targetDate,
    firstRaceAt,
    timeEstimated: true,
    status: DEFAULT_RACE_DAY_STATUS,
    dateStatus: resolveRaceDayDateStatus(['tentative']),
    refundPolicy,
  };
}

export async function upsertTargetRaceDays(
  db: Db,
  dayEntries: readonly DayEntry[],
  warnings: string[],
): Promise<Map<string, number>> {
  const { byKey: existingByKey, slugCollisions } = await loadExistingTargetDays(db, dayEntries);
  const metaByKey = new Map(dayEntries);
  const { activeExisting, skippedKeys, targetDayIdByKey } = classifyTargetDays(
    existingByKey,
    slugCollisions,
    metaByKey,
    warnings,
  );

  const toInsert = dayEntries.filter(
    ([key]) => !existingByKey.has(key) && !skippedKeys.has(key),
  );
  const refundPolicy = await loadDefaultRefundPolicy(db);
  for (const batch of chunks(toInsert)) {
    await db
      .insert(raceDays)
      .values(batch.map(([, meta]) => buildInsertRaceDayValue(meta, refundPolicy)))
      .onConflictDoNothing();
  }

  await reconcileExistingTargetDays(db, activeExisting, metaByKey, warnings);

  const unresolved = dayEntries.filter(
    ([key]) => !targetDayIdByKey.has(key) && !skippedKeys.has(key),
  );
  if (unresolved.length > 0) {
    const { byKey: insertedByKey } = await loadExistingTargetDays(db, unresolved);
    for (const [key, row] of insertedByKey) {
      if (!TERMINAL_DAY_STATUSES.has(row.status)) {
        targetDayIdByKey.set(key, row.id);
      }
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
    const resolvedDayId = targetDayIdByKey.get(key);
    if (resolvedDayId === undefined) continue;
    const seenStandIds = new Set<number>();
    for (const srcDayId of meta.srcDayIds) {
      for (const p of pricesBySrcDay.get(srcDayId) ?? []) {
        if (!seenStandIds.has(p.standId)) {
          seenStandIds.add(p.standId);
          standValues.push({
            raceDayId: resolvedDayId,
            standId: p.standId,
            venueId: meta.venueId,
            priceMinor: p.priceMinor,
            currency: p.currency,
          });
        }
      }
    }
  }
  for (const batch of chunks(standValues)) {
    await db.insert(raceDayStands).values(batch).onConflictDoNothing();
  }
}
