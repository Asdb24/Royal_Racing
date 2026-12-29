import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands } from '@/db/schema';
import { raceDayLockCutoffDate, type RaceDayStatus } from './race-day-lock';
import type { ExistingSeasons, VenueRefMeta } from './season-read';
import type { SeasonPlan } from './seasons';
import type { LoadedImportData, LoadedSeasonFile } from './types';
import type { ExistingVenues, VenuePlan } from './venues';

/** Sales can be closed days before the races, and ticket holders still come. */
const STILL_TO_BE_RUN: readonly RaceDayStatus[] = ['on_sale', 'closed'];
const isStillToBeRun = (status: RaceDayStatus) => STILL_TO_BE_RUN.includes(status);

export function buildVenueRefMaps(
  existingVenues: ExistingVenues | null,
  incomingVenues: LoadedImportData['venues'],
  retireMissing: boolean,
) {
  const replace = retireMissing && incomingVenues !== null;
  const countryBySlug = new Map(replace ? [] : (existingVenues?.countryBySlug ?? []));
  const timezoneBySlug = new Map(replace ? [] : (existingVenues?.timezoneBySlug ?? []));
  const venueMetaBySlug = new Map<string, VenueRefMeta>();
  if (!replace && existingVenues) {
    for (const [slug, v] of existingVenues.bySlug) {
      venueMetaBySlug.set(slug, { status: v.status, disciplines: v.disciplines });
    }
  }
  for (const row of incomingVenues ?? []) {
    countryBySlug.set(row.data.slug, row.data.country);
    timezoneBySlug.set(row.data.slug, row.data.timezone);
    venueMetaBySlug.set(row.data.slug, { status: row.data.status, disciplines: row.data.discipline });
  }
  return { countryBySlug, timezoneBySlug, venueMetaBySlug };
}

export function missingRaceKeys(seasonPlan: SeasonPlan | null): Set<string> {
  return new Set(
    seasonPlan?.filePlans.flatMap((fp) => fp.report.missing.map((slug) => `${slug}|${fp.season}`)),
  );
}

export interface VenueTransitionSeasonCtx {
  seasonFiles: readonly LoadedSeasonFile[];
  existingSeasons: ExistingSeasons | null;
  /** `slug|season` of the races this run removes with `--retire-missing`. */
  retiringRaceKeys: ReadonlySet<string>;
}

function findDepartingFutureOpenDayIds(
  venueSlug: string,
  cutoff: string,
  ctx: VenueTransitionSeasonCtx,
): number[] {
  if (!ctx.existingSeasons || ctx.seasonFiles.length === 0) return [];
  const incomingByKey = new Map<string, { venueSlug: string; onDate: string }>();
  const incomingDayKeys = new Set<string>();
  for (const sf of ctx.seasonFiles) {
    for (const { data: r } of sf.rows) {
      incomingByKey.set(`${r.slug}|${sf.season}`, { venueSlug: r.venue_slug, onDate: r.on_date });
      incomingDayKeys.add(`${r.venue_slug}|${r.on_date}`);
    }
  }
  const byDay = new Map<number, { onDate: string; total: number; leaving: number }>();
  for (const er of ctx.existingSeasons.races) {
    if (er.venueSlug !== venueSlug || !isStillToBeRun(er.raceDayStatus) || er.onDate < cutoff) continue;
    const rec = byDay.get(er.raceDayId) ?? { onDate: er.onDate, total: 0, leaving: 0 };
    rec.total++;
    const raceKey = `${er.seriesSlug}|${er.season}`;
    const next = incomingByKey.get(raceKey);
    const moved = next !== undefined && (next.venueSlug !== er.venueSlug || next.onDate !== er.onDate);
    if (moved || ctx.retiringRaceKeys.has(raceKey)) rec.leaving++;
    byDay.set(er.raceDayId, rec);
  }
  const departing: number[] = [];
  for (const [dayId, rec] of byDay) {
    if (rec.total > 0 && rec.leaving === rec.total && !incomingDayKeys.has(`${venueSlug}|${rec.onDate}`)) {
      departing.push(dayId);
    }
  }
  return departing;
}

async function countFutureOpenDays(
  db: Db,
  venueId: number,
  cutoff: string,
  excludeDayIds: readonly number[],
): Promise<number> {
  const conds = [
    eq(raceDays.venueId, venueId),
    inArray(raceDays.status, [...STILL_TO_BE_RUN]),
    sql`${raceDays.onDate} >= ${cutoff}::date`,
    ...(excludeDayIds.length > 0 ? [notInArray(raceDays.id, [...excludeDayIds])] : []),
  ];
  const [future] = await db.select({ count: sql<number>`count(*)::int` }).from(raceDays).where(and(...conds));
  return future?.count ?? 0;
}

export async function validateVenueTransitions(
  db: Db,
  venuePlan: VenuePlan,
  existing: ExistingVenues,
  nowIso: string,
  seasonCtx?: VenueTransitionSeasonCtx,
): Promise<string[]> {
  const errors: string[] = [];
  for (const entry of venuePlan.toWrite) {
    const r = entry.data;
    const cur = existing.bySlug.get(r.slug);
    if (!cur) continue;
    if (cur.status !== r.status && (r.status === 'closed' || r.status === 'suspended')) {
      const cutoff = raceDayLockCutoffDate(cur.timezone, r.timezone, nowIso);
      const departing = seasonCtx ? findDepartingFutureOpenDayIds(r.slug, cutoff, seasonCtx) : [];
      const count = await countFutureOpenDays(db, cur.id, cutoff, departing);
      if (count > 0) {
        errors.push(`venues.csv dòng ${entry.line}: không thể chuyển "${r.slug}" sang ${r.status} khi còn ${count} ngày đua on_sale hoặc closed trong tương lai`);
      }
    }
    if (cur.country !== r.country) {
      const [standCount] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(raceDayStands)
        .innerJoin(raceDays, eq(raceDayStands.raceDayId, raceDays.id))
        .where(eq(raceDays.venueId, cur.id));
      if ((standCount?.count ?? 0) > 0) {
        errors.push(
          `venues.csv dòng ${entry.line}: không thể đổi country của "${r.slug}" từ ${cur.country} ` +
            `sang ${r.country} khi đã có ${standCount!.count} mức giá khán đài`,
        );
      }
    }
  }
  return errors;
}

export async function assertNoFutureOpenDays(
  db: Db,
  venuePlan: VenuePlan,
  existing: ExistingVenues,
  nowIso: string,
): Promise<void> {
  const errors: string[] = [];
  for (const entry of venuePlan.toWrite) {
    const r = entry.data;
    const cur = existing.bySlug.get(r.slug);
    if (!cur || cur.status === r.status || (r.status !== 'closed' && r.status !== 'suspended')) continue;
    const count = await countFutureOpenDays(db, cur.id, raceDayLockCutoffDate(cur.timezone, r.timezone, nowIso), []);
    if (count > 0) {
      errors.push(`venues.csv dòng ${entry.line}: không thể chuyển "${r.slug}" sang ${r.status} khi còn ${count} ngày đua on_sale hoặc closed trong tương lai`);
    }
  }
  if (errors.length > 0) throw new Error(errors.join('\n'));
}
