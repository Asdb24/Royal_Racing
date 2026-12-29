import { asc, eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { addOns, raceDayAddOns, raceDays, venues } from '@/db/schema';
import type { AddOnRow } from './add-ons-schema';
import { chunks } from './batch';
import type { ParsedCsvRow } from './csv';
import type { FileImportReport } from './types';

export interface ExistingAddOn {
  id: number;
  kind: AddOnRow['kind'];
  nameEn: string;
  nameJa: string;
  nameVi: string;
}

export interface AddOnDayTarget {
  raceDayId: number;
  country: 'US' | 'JP';
}

export interface ExistingAddOnsState {
  byKey: Map<string, ExistingAddOn>;
  dayTargets: AddOnDayTarget[];
  seededPairs: Set<string>;
}

export interface AddOnPlan {
  toInsert: AddOnRow[];
  toUpdate: Array<{ id: number; row: AddOnRow }>;
  missingDayPairs: number;
  report: FileImportReport;
}

export function addOnIdentityKey(kind: string, nameEn: string): string {
  return `${kind}|${nameEn.trim()}`;
}

export async function readAddOnsState(db: Db): Promise<ExistingAddOnsState> {
  const [addonRows, dayRows, seededRows] = await Promise.all([
    db.select().from(addOns),
    db
      .select({ raceDayId: raceDays.id, country: venues.country })
      .from(raceDays)
      .innerJoin(venues, eq(raceDays.venueId, venues.id)),
    db
      .select({ raceDayId: raceDayAddOns.raceDayId, addOnId: raceDayAddOns.addOnId })
      .from(raceDayAddOns),
  ]);

  const byKey = new Map<string, ExistingAddOn>();
  for (const row of addonRows) {
    byKey.set(addOnIdentityKey(row.kind, row.nameEn), row);
  }
  const seededPairs = new Set<string>();
  for (const pair of seededRows) {
    seededPairs.add(`${pair.raceDayId}|${pair.addOnId}`);
  }
  return { byKey, dayTargets: dayRows, seededPairs };
}

export function planAddOns(
  existing: ExistingAddOnsState,
  rows: readonly ParsedCsvRow<AddOnRow>[],
  incomingDayCount?: number,
): AddOnPlan {
  const toInsert: AddOnRow[] = [];
  const toUpdate: Array<{ id: number; row: AddOnRow }> = [];
  let missingDayPairs = 0;
  const totalDayTargets = incomingDayCount ?? existing.dayTargets.length;

  for (const entry of rows) {
    const row = entry.data;
    const found = existing.byKey.get(addOnIdentityKey(row.kind, row.name_en));
    if (!found) {
      toInsert.push(row);
      missingDayPairs += totalDayTargets;
      continue;
    }
    if (found.nameJa !== row.name_ja || found.nameVi !== row.name_vi) {
      toUpdate.push({ id: found.id, row });
    }
    for (const day of existing.dayTargets) {
      if (!existing.seededPairs.has(`${day.raceDayId}|${found.id}`)) {
        missingDayPairs += 1;
      }
    }
    missingDayPairs += Math.max(0, totalDayTargets - existing.dayTargets.length);
  }

  return {
    toInsert,
    toUpdate,
    missingDayPairs,
    report: {
      file: 'add-ons.csv',
      added: toInsert.length + missingDayPairs,
      changed: toUpdate.length,
      missing: [],
    },
  };
}

function buildRaceDayAddOnValues(
  rows: readonly ParsedCsvRow<AddOnRow>[],
  allDays: readonly AddOnDayTarget[],
  idByKey: ReadonlyMap<string, number>,
  seededPairs: ReadonlySet<string>,
) {
  const values: Array<{
    raceDayId: number;
    addOnId: number;
    priceMinor: number;
    currency: 'USD' | 'JPY';
    capacity: number;
  }> = [];
  for (const entry of rows) {
    const row = entry.data;
    const addOnId = idByKey.get(addOnIdentityKey(row.kind, row.name_en));
    if (!addOnId) continue;
    for (const day of allDays) {
      if (seededPairs.has(`${day.raceDayId}|${addOnId}`)) continue;
      const isUs = day.country === 'US';
      values.push({
        raceDayId: day.raceDayId,
        addOnId,
        priceMinor: isUs ? row.price_usd_minor : row.price_jpy_minor,
        currency: isUs ? 'USD' : 'JPY',
        capacity: row.capacity,
      });
    }
  }
  return values;
}

export async function writeAddOns(
  tx: Db,
  plan: AddOnPlan,
  rows: readonly ParsedCsvRow<AddOnRow>[],
  existing: ExistingAddOnsState,
): Promise<void> {
  const idByKey = new Map<string, number>();
  for (const [key, item] of existing.byKey) idByKey.set(key, item.id);

  for (const row of plan.toInsert) {
    const [inserted] = await tx
      .insert(addOns)
      .values({ kind: row.kind, nameEn: row.name_en, nameJa: row.name_ja, nameVi: row.name_vi })
      .returning({ id: addOns.id });
    if (inserted) idByKey.set(addOnIdentityKey(row.kind, row.name_en), inserted.id);
  }
  for (const item of plan.toUpdate) {
    await tx
      .update(addOns)
      .set({ nameJa: item.row.name_ja, nameVi: item.row.name_vi })
      .where(eq(addOns.id, item.id));
  }

  const allDays = await tx
    .select({ raceDayId: raceDays.id, country: venues.country })
    .from(raceDays)
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .orderBy(asc(raceDays.id));
  const values = buildRaceDayAddOnValues(rows, allDays, idByKey, existing.seededPairs);
  for (const batch of chunks(values, 500)) {
    await tx.insert(raceDayAddOns).values(batch).onConflictDoNothing();
  }
}
