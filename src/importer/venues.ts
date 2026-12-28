import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, raceDayStands, stands, venues } from '@/db/schema';
import { chunks } from './batch';
import type { ParsedCsvRow } from './csv';
import type { VenueRow } from './rows';

export const DEFAULT_STANDS = [
  { code: 'bend', kind: 'reserved', capacity: 180, covered: false, trackView: 'bend' },
  { code: 'main', kind: 'reserved', capacity: 180, covered: true, trackView: 'main' },
  { code: 'finish', kind: 'reserved', capacity: 180, covered: true, trackView: 'finish' },
  { code: 'standing', kind: 'general', capacity: 200, covered: false, trackView: 'rail' },
] as const;

export type VenueRecord = typeof venues.$inferSelect;
export type StandRecord = typeof stands.$inferSelect;

export interface ExistingVenues {
  bySlug: Map<string, VenueRecord>;
  countryBySlug: Map<string, 'US' | 'JP'>;
  timezoneBySlug: Map<string, string>;
}

export interface VenuePlan {
  added: number;
  changed: number;
  missing: string[];
  toWrite: ParsedCsvRow<VenueRow>[];
  changedTimezoneSlugs: Set<string>;
  changedTimezones: Map<string, { oldTimezone: string; newTimezone: string }>;
}

export interface WrittenVenues {
  venueBySlug: Map<string, VenueRecord>;
  standsByVenueId: Map<number, StandRecord[]>;
  venuesWithNewStands: Set<number>;
}

function sameArray<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}

function isVenueChanged(cur: VenueRecord, r: VenueRow): boolean {
  return (
    cur.nameEn !== r.name_en ||
    cur.nameJa !== r.name_ja ||
    cur.country !== r.country ||
    cur.region !== r.region ||
    cur.timezone !== r.timezone ||
    cur.lat !== r.lat ||
    cur.lng !== r.lng ||
    !sameArray(cur.surface, r.surface) ||
    cur.direction !== r.direction ||
    !sameArray(cur.disciplines, r.discipline) ||
    cur.organiser !== r.organiser ||
    cur.status !== r.status ||
    cur.circumferenceM !== r.circumference_m ||
    cur.sourceUrl !== r.source_url
  );
}

export async function readVenues(db: Db): Promise<ExistingVenues> {
  const rows = await db.select().from(venues);
  const bySlug = new Map<string, VenueRecord>();
  const countryBySlug = new Map<string, 'US' | 'JP'>();
  const timezoneBySlug = new Map<string, string>();
  for (const row of rows) {
    bySlug.set(row.slug, row);
    countryBySlug.set(row.slug, row.country);
    timezoneBySlug.set(row.slug, row.timezone);
  }
  return { bySlug, countryBySlug, timezoneBySlug };
}

export function planVenues(
  existing: ExistingVenues,
  incoming: readonly ParsedCsvRow<VenueRow>[],
): VenuePlan {
  const incomingSlugs = new Set(incoming.map((r) => r.data.slug));
  const missing = [...existing.bySlug.keys()].filter((s) => !incomingSlugs.has(s)).sort();
  const toWrite: ParsedCsvRow<VenueRow>[] = [];
  const changedTimezoneSlugs = new Set<string>();
  const changedTimezones = new Map<string, { oldTimezone: string; newTimezone: string }>();
  let added = 0;
  let changed = 0;

  for (const entry of incoming) {
    const cur = existing.bySlug.get(entry.data.slug);
    if (!cur) {
      added++;
      toWrite.push(entry);
    } else if (isVenueChanged(cur, entry.data)) {
      changed++;
      toWrite.push(entry);
      if (cur.timezone !== entry.data.timezone) {
        changedTimezoneSlugs.add(entry.data.slug);
        changedTimezones.set(entry.data.slug, {
          oldTimezone: cur.timezone,
          newTimezone: entry.data.timezone,
        });
      }
    }
  }

  return { added, changed, missing, toWrite, changedTimezoneSlugs, changedTimezones };
}

export async function validateVenueTransitions(
  db: Db,
  venuePlan: VenuePlan,
  existing: ExistingVenues,
  nowIso: string,
): Promise<string[]> {
  const errors: string[] = [];
  for (const entry of venuePlan.toWrite) {
    const r = entry.data;
    const cur = existing.bySlug.get(r.slug);
    if (!cur) continue;
    if (cur.status !== r.status && (r.status === 'closed' || r.status === 'suspended')) {
      const [future] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(raceDays)
        .where(
          and(
            eq(raceDays.venueId, cur.id),
            eq(raceDays.status, 'on_sale'),
            sql`${raceDays.onDate} >= (${nowIso}::timestamptz AT TIME ZONE ${cur.timezone})::date`,
          ),
        );
      if ((future?.count ?? 0) > 0) {
        errors.push(
          `venues.csv dòng ${entry.line}: không thể chuyển "${r.slug}" sang ${r.status} khi còn ${future!.count} ngày đua on_sale trong tương lai`,
        );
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
          `venues.csv dòng ${entry.line}: không thể đổi country của "${r.slug}" từ ${cur.country} sang ${r.country} khi đã có ${standCount!.count} mức giá khán đài`,
        );
      }
    }
  }
  return errors;
}

async function ensureDefaultStands(
  tx: Db,
  venueBySlug: Map<string, VenueRecord>,
): Promise<{ standsByVenueId: Map<number, StandRecord[]>; venuesWithNewStands: Set<number> }> {
  const standsByVenueId = new Map<number, StandRecord[]>();
  const venuesWithNewStands = new Set<number>();
  const allVenues = [...venueBySlug.values()];
  if (allVenues.length === 0) {
    return { standsByVenueId, venuesWithNewStands };
  }

  const existingStands = await tx.select().from(stands);
  const existingKeys = new Set<string>();
  for (const s of existingStands) {
    existingKeys.add(`${s.venueId}|${s.code}`);
    const list = standsByVenueId.get(s.venueId) ?? [];
    list.push(s);
    standsByVenueId.set(s.venueId, list);
  }

  const missingStands = allVenues.flatMap((v) =>
    DEFAULT_STANDS.filter((s) => !existingKeys.has(`${v.id}|${s.code}`)).map((s) => ({
      venueId: v.id,
      code: s.code,
      kind: s.kind,
      capacity: s.capacity,
      covered: s.covered,
      trackView: s.trackView,
    })),
  );

  for (const batch of chunks(missingStands)) {
    const inserted = await tx.insert(stands).values(batch).onConflictDoNothing().returning();
    for (const s of inserted) {
      venuesWithNewStands.add(s.venueId);
      const list = standsByVenueId.get(s.venueId) ?? [];
      list.push(s);
      standsByVenueId.set(s.venueId, list);
    }
  }

  return { standsByVenueId, venuesWithNewStands };
}

const VENUE_UPDATE_SET = {
  nameEn: sql`excluded.name_en`,
  nameJa: sql`excluded.name_ja`,
  country: sql`excluded.country`,
  region: sql`excluded.region`,
  timezone: sql`excluded.timezone`,
  lat: sql`excluded.lat`,
  lng: sql`excluded.lng`,
  surface: sql`excluded.surface`,
  direction: sql`excluded.direction`,
  disciplines: sql`excluded.disciplines`,
  organiser: sql`excluded.organiser`,
  status: sql`excluded.status`,
  circumferenceM: sql`excluded.circumference_m`,
  sourceUrl: sql`excluded.source_url`,
};

function toVenueValues(r: VenueRow) {
  return {
    slug: r.slug,
    nameEn: r.name_en,
    nameJa: r.name_ja,
    country: r.country,
    region: r.region,
    timezone: r.timezone,
    lat: r.lat,
    lng: r.lng,
    surface: r.surface,
    direction: r.direction,
    disciplines: r.discipline,
    organiser: r.organiser,
    status: r.status,
    circumferenceM: r.circumference_m,
    sourceUrl: r.source_url,
  };
}

export async function writeVenues(
  tx: Db,
  plan: VenuePlan | null,
  existing: ExistingVenues,
  ensureStands: boolean,
): Promise<WrittenVenues> {
  const venueBySlug = new Map(existing.bySlug);

  if (plan && plan.toWrite.length > 0) {
    for (const batch of chunks(plan.toWrite)) {
      const returned = await tx
        .insert(venues)
        .values(batch.map(({ data: r }) => toVenueValues(r)))
        .onConflictDoUpdate({
          target: venues.slug,
          set: VENUE_UPDATE_SET,
        })
        .returning();

      for (const row of returned) {
        venueBySlug.set(row.slug, row);
      }
    }
  }

  if (!ensureStands) {
    return {
      venueBySlug,
      standsByVenueId: new Map(),
      venuesWithNewStands: new Set(),
    };
  }

  const standState = await ensureDefaultStands(tx, venueBySlug);
  return {
    venueBySlug,
    standsByVenueId: standState.standsByVenueId,
    venuesWithNewStands: standState.venuesWithNewStands,
  };
}
