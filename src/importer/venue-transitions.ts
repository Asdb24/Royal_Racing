import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, races, venueEvents } from '@/db/schema';
import type { VenueTransitionIssue } from './errors';
import { throwImporterIssues } from './format-vi';
import { raceDayLockCutoffDate, type RaceDayStatus } from './race-day-lock';
import type { VenueRow } from './rows';
import type { ExistingSeasons, VenueRefMeta } from './season-read';
import type { SeasonPlan } from './seasons';
import type { LoadedImportData, LoadedSeasonFile } from './types';
import type { ExistingVenues, VenuePlan } from './venues';

type ExistingVenue = ExistingVenues['bySlug'] extends ReadonlyMap<string, infer V> ? V : never;

export interface LineVenueTransitionIssue {
  line: number;
  issue: VenueTransitionIssue;
}

/** Sales can be closed days before the races, and ticket holders still come. */
const STILL_TO_BE_RUN: readonly RaceDayStatus[] = ['on_sale', 'closed'];
const isStillToBeRun = (status: RaceDayStatus) => STILL_TO_BE_RUN.includes(status);

export function buildVenueRefMaps(
  existingVenues: ExistingVenues | null,
  incomingVenues: LoadedImportData['venues'],
  retireMissing: boolean,
  keepExisting = false,
) {
  const replace = retireMissing && incomingVenues !== null;
  const countryBySlug = new Map(replace ? [] : (existingVenues?.countryBySlug ?? []));
  const timezoneBySlug = new Map(replace ? [] : (existingVenues?.timezoneBySlug ?? []));
  const venueMetaBySlug = new Map<string, VenueRefMeta>();
  if (!replace && existingVenues) {
    for (const [slug, v] of existingVenues.bySlug) {
      venueMetaBySlug.set(slug, {
        status: v.status,
        disciplines: v.disciplines,
        editedByAdmin: keepExisting && v.editedByAdminAt !== null,
      });
    }
  }
  for (const row of incomingVenues ?? []) {
    const existing = existingVenues?.bySlug.get(row.data.slug);
    if (keepExisting && existing && existing.editedByAdminAt !== null) {
      continue;
    }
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

async function findOpenDaysIssue(
  db: Db,
  r: VenueRow,
  cur: ExistingVenue,
  nowIso: string,
  seasonCtx?: VenueTransitionSeasonCtx,
  excludeDayIds?: readonly number[],
): Promise<VenueTransitionIssue | null> {
  if (cur.status === r.status || (r.status !== 'closed' && r.status !== 'suspended')) return null;
  const cutoff = raceDayLockCutoffDate(cur.timezone, r.timezone, nowIso);
  const departing = excludeDayIds
    ? [...excludeDayIds]
    : seasonCtx
      ? findDepartingFutureOpenDayIds(r.slug, cutoff, seasonCtx)
      : [];
  const count = await countFutureOpenDays(db, cur.id, cutoff, departing);
  if (count === 0) return null;
  return { code: 'VENUE_HAS_FUTURE_OPEN_DAYS', venueSlug: r.slug, targetStatus: r.status, count };
}

async function findCountryBlockIssues(db: Db, r: VenueRow, cur: ExistingVenue): Promise<VenueTransitionIssue[]> {
  if (cur.country === r.country) return [];
  const issues: VenueTransitionIssue[] = [];
  const [standCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(raceDayStands)
    .innerJoin(raceDays, eq(raceDayStands.raceDayId, raceDays.id))
    .where(eq(raceDays.venueId, cur.id));
  if ((standCount?.count ?? 0) > 0) {
    issues.push({
      code: 'VENUE_COUNTRY_HAS_PRICED_STANDS', venueSlug: r.slug,
      fromCountry: cur.country, toCountry: r.country, count: standCount!.count,
    });
  }
  const [eventCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(venueEvents)
    .where(eq(venueEvents.venueId, cur.id));
  if ((eventCount?.count ?? 0) > 0) {
    issues.push({
      code: 'VENUE_COUNTRY_HAS_EVENTS', venueSlug: r.slug,
      fromCountry: cur.country, toCountry: r.country, count: eventCount!.count,
    });
  }
  const [raceCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(races)
    .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
    .where(eq(raceDays.venueId, cur.id));
  if ((raceCount?.count ?? 0) > 0) {
    issues.push({
      code: 'VENUE_COUNTRY_HAS_RACES', venueSlug: r.slug,
      fromCountry: cur.country, toCountry: r.country, count: raceCount!.count,
    });
  }
  return issues;
}

export async function validateVenueTransitions(
  db: Db,
  venuePlan: VenuePlan,
  existing: ExistingVenues,
  nowIso: string,
  seasonCtx?: VenueTransitionSeasonCtx,
): Promise<LineVenueTransitionIssue[]> {
  const issues: LineVenueTransitionIssue[] = [];
  for (const { line, data } of venuePlan.toWrite) {
    const cur = existing.bySlug.get(data.slug);
    if (!cur) continue;
    const openDays = await findOpenDaysIssue(db, data, cur, nowIso, seasonCtx);
    if (openDays) issues.push({ line, issue: openDays });
    for (const issue of await findCountryBlockIssues(db, data, cur)) {
      issues.push({ line, issue });
    }
  }
  return issues;
}

export function throwVenueTransitionIssues(issues: readonly LineVenueTransitionIssue[]): void {
  if (issues.length > 0) throwImporterIssues(issues.map(({ line, issue }) => ({ ...issue, file: 'venues.csv', line })));
}

export async function assertNoFutureOpenDays(
  db: Db,
  venuePlan: VenuePlan,
  existing: ExistingVenues,
  nowIso: string,
  excludeDayIds?: readonly number[],
): Promise<void> {
  const issues: LineVenueTransitionIssue[] = [];
  for (const { line, data } of venuePlan.toWrite) {
    const cur = existing.bySlug.get(data.slug);
    const issue = cur ? await findOpenDaysIssue(db, data, cur, nowIso, undefined, excludeDayIds) : null;
    if (issue) issues.push({ line, issue });
  }
  throwVenueTransitionIssues(issues);
}
