import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import {
  horseJockeys,
  horseTitles,
  horses,
  imports,
  jockeys,
  raceDays,
  raceDayStands,
  raceSeries,
  races,
  stands,
  venueEventHorses,
  venueEvents,
  venues,
} from '@/db/schema';
import type { ParsedCsvRow } from './csv';
import { normalizeJapaneseRaceName } from './normalize-ja';
import type {
  HorseJockeyRow,
  HorseRow,
  HorseTitleRow,
  JockeyRow,
  RaceRow,
  SourceGroup,
  VenueEventFilename,
  VenueEventRow,
  VenueRow,
  VenueSurface,
} from './rows';

export const IMPORTER_LOCK_KEY = 728391045;
const BATCH_SIZE = 250;

export interface LoadedSeasonFile {
  file: string;
  season: number;
  sourceGroup: SourceGroup;
  rows: ParsedCsvRow<RaceRow>[];
}

export interface LoadedVenueEventFile {
  file: VenueEventFilename;
  rows: ParsedCsvRow<VenueEventRow>[];
}

export interface LoadedImportData {
  venues: ParsedCsvRow<VenueRow>[] | null;
  seasonFiles: LoadedSeasonFile[];
  horses: ParsedCsvRow<HorseRow>[] | null;
  horseTitles: ParsedCsvRow<HorseTitleRow>[] | null;
  jockeys: ParsedCsvRow<JockeyRow>[] | null;
  horseJockeys: ParsedCsvRow<HorseJockeyRow>[] | null;
  venueEventFiles: LoadedVenueEventFile[];
}

export interface FileImportReport {
  file: string;
  added: number;
  changed: number;
  missing: string[];
}

export interface ImportReport {
  files: FileImportReport[];
  ok: boolean;
}

const DEFAULT_STANDS = [
  { code: 'bend', kind: 'reserved', capacity: 180, covered: false, trackView: 'bend' },
  { code: 'main', kind: 'reserved', capacity: 180, covered: true, trackView: 'main' },
  { code: 'finish', kind: 'reserved', capacity: 180, covered: true, trackView: 'finish' },
  { code: 'standing', kind: 'general', capacity: 200, covered: false, trackView: 'rail' },
] as const;

const DEMO_PRICES: Record<
  'US' | 'JP',
  { currency: 'USD' | 'JPY'; prices: Record<(typeof DEFAULT_STANDS)[number]['code'], number> }
> = {
  US: {
    currency: 'USD',
    prices: { bend: 4500, main: 12000, finish: 28000, standing: 2500 },
  },
  JP: {
    currency: 'JPY',
    prices: { bend: 4000, main: 12000, finish: 30000, standing: 2000 },
  },
};

function chunks<T>(items: readonly T[], size = BATCH_SIZE): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size));
  }
  return result;
}

function sameSurfaceArray(a: readonly VenueSurface[], b: readonly VenueSurface[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}

export function defaultOpeningTime(country: 'US' | 'JP'): string {
  return country === 'JP' ? '10:00' : '11:00';
}

function sqlLocalTimestamp(onDate: string, timeHHMM: string, timezone: string) {
  return sql`(${onDate}::date + ${timeHHMM}::time) AT TIME ZONE ${timezone}`;
}

export function normalizeRaceRows(rows: readonly ParsedCsvRow<RaceRow>[]): ParsedCsvRow<RaceRow>[] {
  return rows.map((entry) => ({
    line: entry.line,
    data: {
      ...entry.data,
      name_ja: entry.data.name_ja === null ? null : normalizeJapaneseRaceName(entry.data.name_ja),
    },
  }));
}

async function computeMissingAndValidateRefs(
  tx: Db,
  data: LoadedImportData,
): Promise<{ fileReports: FileImportReport[]; hasMissing: boolean }> {
  const existingVenues = await tx
    .select({ id: venues.id, slug: venues.slug, country: venues.country })
    .from(venues);
  const existingVenueSlugs = new Set(existingVenues.map((v) => v.slug));
  const venueCountryBySlug = new Map(existingVenues.map((v) => [v.slug, v.country]));
  if (data.venues) {
    for (const row of data.venues) venueCountryBySlug.set(row.data.slug, row.data.country);
  }
  const availableVenueSlugs = new Set(venueCountryBySlug.keys());

  const existingHorses = await tx.select({ id: horses.id, slug: horses.slug }).from(horses);
  const existingHorseSlugs = new Set(existingHorses.map((h) => h.slug));
  const availableHorseSlugs = new Set(existingHorseSlugs);
  if (data.horses) {
    for (const row of data.horses) availableHorseSlugs.add(row.data.slug);
  }

  const existingJockeys = await tx.select({ id: jockeys.id, slug: jockeys.slug }).from(jockeys);
  const existingJockeySlugs = new Set(existingJockeys.map((j) => j.slug));
  const availableJockeySlugs = new Set(existingJockeySlugs);
  if (data.jockeys) {
    for (const row of data.jockeys) availableJockeySlugs.add(row.data.slug);
  }

  const refErrors: string[] = [];

  for (const sf of data.seasonFiles) {
    for (const row of sf.rows) {
      if (!availableVenueSlugs.has(row.data.venue_slug)) {
        refErrors.push(
          `${sf.file} dòng ${row.line}: venue_slug "${row.data.venue_slug}" không tồn tại`,
        );
      }
    }
  }

  if (data.horseTitles) {
    for (const row of data.horseTitles) {
      if (!availableHorseSlugs.has(row.data.horse_slug)) {
        refErrors.push(
          `horse-titles.csv dòng ${row.line}: horse_slug "${row.data.horse_slug}" không tồn tại`,
        );
      }
    }
  }

  if (data.horseJockeys) {
    for (const row of data.horseJockeys) {
      if (!availableHorseSlugs.has(row.data.horse_slug)) {
        refErrors.push(
          `horse-jockeys.csv dòng ${row.line}: horse_slug "${row.data.horse_slug}" không tồn tại`,
        );
      }
      if (!availableJockeySlugs.has(row.data.jockey_slug)) {
        refErrors.push(
          `horse-jockeys.csv dòng ${row.line}: jockey_slug "${row.data.jockey_slug}" không tồn tại`,
        );
      }
    }
  }

  for (const ef of data.venueEventFiles) {
    const expectedCountry = ef.file === 'venue-events-us.csv' ? 'US' : 'JP';
    for (const row of ef.rows) {
      const venueCountry = venueCountryBySlug.get(row.data.venue_slug);
      if (!venueCountry) {
        refErrors.push(
          `${ef.file} dòng ${row.line}: venue_slug "${row.data.venue_slug}" không tồn tại`,
        );
      } else if (venueCountry !== expectedCountry) {
        refErrors.push(
          `${ef.file} dòng ${row.line}: trường đua "${row.data.venue_slug}" thuộc ${venueCountry}, cần ${expectedCountry}`,
        );
      }
      for (const horseSlug of row.data.horse_slugs) {
        if (!availableHorseSlugs.has(horseSlug)) {
          refErrors.push(
            `${ef.file} dòng ${row.line}: horse_slug "${horseSlug}" không tồn tại`,
          );
        }
      }
    }
  }

  if (refErrors.length > 0) {
    throw new Error(refErrors.join('\n'));
  }

  const fileReports: FileImportReport[] = [];

  if (data.venues) {
    const incoming = new Set(data.venues.map((r) => r.data.slug));
    const missing = [...existingVenueSlugs].filter((s) => !incoming.has(s)).sort();
    fileReports.push({ file: 'venues.csv', added: 0, changed: 0, missing });
  }

  const seasonGroupIncoming = new Map<string, Set<string>>();
  for (const sf of data.seasonFiles) {
    const key = `${sf.season}:${sf.sourceGroup}`;
    const set = seasonGroupIncoming.get(key) ?? new Set<string>();
    for (const r of sf.rows) set.add(r.data.slug);
    seasonGroupIncoming.set(key, set);
  }

  const reportedGroups = new Set<string>();
  for (const sf of data.seasonFiles) {
    const key = `${sf.season}:${sf.sourceGroup}`;
    let missing: string[] = [];
    if (!reportedGroups.has(key)) {
      reportedGroups.add(key);
      const existingRaces = await tx
        .select({ slug: raceSeries.slug })
        .from(races)
        .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
        .where(and(eq(races.season, sf.season), eq(races.sourceGroup, sf.sourceGroup)));
      const incoming = seasonGroupIncoming.get(key)!;
      missing = existingRaces
        .map((r) => r.slug)
        .filter((s) => !incoming.has(s))
        .sort();
    }
    fileReports.push({ file: sf.file, added: 0, changed: 0, missing });
  }

  if (data.horses) {
    const incoming = new Set(data.horses.map((r) => r.data.slug));
    const missing = [...existingHorseSlugs].filter((s) => !incoming.has(s)).sort();
    fileReports.push({ file: 'horses.csv', added: 0, changed: 0, missing });
  }

  if (data.horseTitles) {
    const existingTitles = await tx
      .select({
        horseSlug: horses.slug,
        titleEn: horseTitles.titleEn,
        year: horseTitles.year,
      })
      .from(horseTitles)
      .innerJoin(horses, eq(horseTitles.horseId, horses.id));
    const incoming = new Set(
      data.horseTitles.map((r) => `${r.data.horse_slug}|${r.data.title_en}|${r.data.year}`),
    );
    const missing = existingTitles
      .map((t) => `${t.horseSlug}|${t.titleEn}|${t.year}`)
      .filter((k) => !incoming.has(k))
      .sort();
    fileReports.push({ file: 'horse-titles.csv', added: 0, changed: 0, missing });
  }

  if (data.jockeys) {
    const incoming = new Set(data.jockeys.map((r) => r.data.slug));
    const missing = [...existingJockeySlugs].filter((s) => !incoming.has(s)).sort();
    fileReports.push({ file: 'jockeys.csv', added: 0, changed: 0, missing });
  }

  if (data.horseJockeys) {
    const existingLinks = await tx
      .select({ horseSlug: horses.slug, jockeySlug: jockeys.slug })
      .from(horseJockeys)
      .innerJoin(horses, eq(horseJockeys.horseId, horses.id))
      .innerJoin(jockeys, eq(horseJockeys.jockeyId, jockeys.id));
    const incoming = new Set(
      data.horseJockeys.map((r) => `${r.data.horse_slug}|${r.data.jockey_slug}`),
    );
    const missing = existingLinks
      .map((l) => `${l.horseSlug}|${l.jockeySlug}`)
      .filter((k) => !incoming.has(k))
      .sort();
    fileReports.push({ file: 'horse-jockeys.csv', added: 0, changed: 0, missing });
  }

  if (data.venueEventFiles.length > 0) {
    const existingEvents = await tx
      .select({
        venueSlug: venues.slug,
        country: venues.country,
        year: venueEvents.year,
        titleEn: venueEvents.titleEn,
      })
      .from(venueEvents)
      .innerJoin(venues, eq(venueEvents.venueId, venues.id));

    for (const ef of data.venueEventFiles) {
      const expectedCountry = ef.file === 'venue-events-us.csv' ? 'US' : 'JP';
      const fileIncoming = new Set(
        ef.rows.map((r) => `${r.data.venue_slug}|${r.data.year}|${r.data.title_en}`),
      );
      const missing = existingEvents
        .filter((e) => e.country === expectedCountry)
        .map((e) => `${e.venueSlug}|${e.year}|${e.titleEn}`)
        .filter((k) => !fileIncoming.has(k))
        .sort();
      fileReports.push({ file: ef.file, added: 0, changed: 0, missing });
    }
  }

  const hasMissing = fileReports.some((f) => f.missing.length > 0);
  return { fileReports, hasMissing };
}

export async function planImport(
  db: Db,
  data: LoadedImportData,
  allowMissing: boolean,
): Promise<ImportReport> {
  const { fileReports, hasMissing } = await computeMissingAndValidateRefs(db, data);
  const reportByFile = new Map(fileReports.map((f) => [f.file, f]));

  if (data.venues) {
    const existing = await db.select().from(venues);
    const bySlug = new Map(existing.map((v) => [v.slug, v]));
    const rep = reportByFile.get('venues.csv')!;
    for (const { data: r } of data.venues) {
      const cur = bySlug.get(r.slug);
      if (!cur) {
        rep.added++;
      } else if (
        cur.nameEn !== r.name_en ||
        cur.nameJa !== r.name_ja ||
        cur.country !== r.country ||
        cur.region !== r.region ||
        cur.timezone !== r.timezone ||
        cur.lat !== r.lat ||
        cur.lng !== r.lng ||
        !sameSurfaceArray(cur.surface, r.surface) ||
        cur.direction !== r.direction ||
        cur.discipline !== r.discipline ||
        cur.organiser !== r.organiser ||
        cur.status !== r.status ||
        cur.circumferenceM !== r.circumference_m ||
        cur.sourceUrl !== r.source_url
      ) {
        rep.changed++;
      }
    }
  }

  if (data.seasonFiles.length > 0) {
    const existingVenues = await db
      .select({ id: venues.id, slug: venues.slug, timezone: venues.timezone })
      .from(venues);
    const venueMeta = new Map(
      existingVenues.map((v) => [v.slug, { id: v.id, timezone: v.timezone }]),
    );
    if (data.venues) {
      for (const { data: v } of data.venues) {
        venueMeta.set(v.slug, {
          id: venueMeta.get(v.slug)?.id ?? -1,
          timezone: v.timezone,
        });
      }
    }

    const existingRaces = await db
      .select({
        seriesSlug: raceSeries.slug,
        nameEn: raceSeries.nameEn,
        nameJa: raceSeries.nameJa,
        season: races.season,
        venueSlug: venues.slug,
        onDate: raceDays.onDate,
        startsAt: races.startsAt,
        dateStatus: races.dateStatus,
        grade: races.grade,
        obstacle: races.obstacle,
        distanceM: races.distanceM,
        surface: races.surface,
        pendingGrade: races.pendingGrade,
        sourceGroup: races.sourceGroup,
        sourceUrl: races.sourceUrl,
      })
      .from(races)
      .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
      .innerJoin(raceDays, eq(races.raceDayId, raceDays.id))
      .innerJoin(venues, eq(raceDays.venueId, venues.id));

    const raceByKey = new Map(existingRaces.map((r) => [`${r.seriesSlug}|${r.season}`, r]));

    // Collect timestamp comparisons so we run them in batched SQL queries instead of N+1
    const startsChecks: Array<{
      key: string;
      onDate: string;
      startLocal: string;
      timezone: string;
      curIso: string;
    }> = [];

    for (const sf of data.seasonFiles) {
      for (const { data: r } of sf.rows) {
        const key = `${r.slug}|${sf.season}`;
        const cur = raceByKey.get(key);
        if (!cur || r.start_local === null || cur.startsAt === null) continue;
        startsChecks.push({
          key,
          onDate: r.on_date,
          startLocal: r.start_local,
          timezone: venueMeta.get(r.venue_slug)!.timezone,
          curIso: cur.startsAt.toISOString(),
        });
      }
    }

    const startsChangedByKey = new Map<string, boolean>();
    for (const batch of chunks(startsChecks)) {
      const valueTuples = batch.map(
        (c) =>
          sql`(${c.key}::text, ${c.onDate}::text, ${c.startLocal}::text, ${c.timezone}::text, ${c.curIso}::text)`,
      );
      const res = await db.execute(sql`
        SELECT v.k,
               ((v.on_date::date + v.start_local::time) AT TIME ZONE v.tz IS DISTINCT FROM v.cur_ts::timestamptz) AS changed
        FROM (VALUES ${sql.join(valueTuples, sql`, `)}) AS v(k, on_date, start_local, tz, cur_ts)
      `);
      const rows = (res as unknown as { rows: Array<{ k: string; changed: boolean }> }).rows;
      for (const row of rows) {
        startsChangedByKey.set(row.k, row.changed === true);
      }
    }

    for (const sf of data.seasonFiles) {
      const rep = reportByFile.get(sf.file)!;
      for (const { data: r } of sf.rows) {
        const key = `${r.slug}|${sf.season}`;
        const cur = raceByKey.get(key);
        if (!cur) {
          rep.added++;
          continue;
        }
        let startsChanged = false;
        if (r.start_local === null) {
          startsChanged = cur.startsAt !== null;
        } else if (cur.startsAt === null) {
          startsChanged = true;
        } else {
          startsChanged = startsChangedByKey.get(key) === true;
        }

        if (
          cur.nameEn !== r.name_en ||
          cur.nameJa !== r.name_ja ||
          cur.venueSlug !== r.venue_slug ||
          cur.onDate !== r.on_date ||
          startsChanged ||
          cur.dateStatus !== r.date_status ||
          cur.grade !== r.grade ||
          cur.obstacle !== r.obstacle ||
          cur.distanceM !== r.distance_m ||
          cur.surface !== r.surface ||
          cur.pendingGrade !== r.pending_grade ||
          cur.sourceGroup !== sf.sourceGroup ||
          cur.sourceUrl !== r.source_url
        ) {
          rep.changed++;
        }
      }
    }
  }

  if (data.horses) {
    const existing = await db.select().from(horses);
    const bySlug = new Map(existing.map((h) => [h.slug, h]));
    const rep = reportByFile.get('horses.csv')!;
    for (const { data: r } of data.horses) {
      const cur = bySlug.get(r.slug);
      if (!cur) {
        rep.added++;
      } else if (
        cur.name !== r.name ||
        cur.nameJa !== r.name_ja ||
        cur.country !== r.country ||
        cur.foaledYear !== r.foaled_year ||
        cur.sex !== r.sex ||
        cur.starts !== r.starts ||
        cur.wins !== r.wins ||
        cur.recordAsOf !== r.record_as_of ||
        cur.active !== r.active ||
        cur.legend !== r.legend ||
        cur.silkPattern !== r.silk_pattern ||
        cur.silkColorA !== r.silk_color_a ||
        cur.silkColorB !== r.silk_color_b ||
        cur.sourceUrl !== r.source_url
      ) {
        rep.changed++;
      }
    }
  }

  if (data.horseTitles) {
    const existing = await db
      .select({
        horseSlug: horses.slug,
        titleEn: horseTitles.titleEn,
        titleJa: horseTitles.titleJa,
        titleVi: horseTitles.titleVi,
        year: horseTitles.year,
      })
      .from(horseTitles)
      .innerJoin(horses, eq(horseTitles.horseId, horses.id));
    const byKey = new Map(existing.map((t) => [`${t.horseSlug}|${t.titleEn}|${t.year}`, t]));
    const rep = reportByFile.get('horse-titles.csv')!;
    for (const { data: r } of data.horseTitles) {
      const cur = byKey.get(`${r.horse_slug}|${r.title_en}|${r.year}`);
      if (!cur) {
        rep.added++;
      } else if (cur.titleJa !== r.title_ja || cur.titleVi !== r.title_vi) {
        rep.changed++;
      }
    }
  }

  if (data.jockeys) {
    const existing = await db.select().from(jockeys);
    const bySlug = new Map(existing.map((j) => [j.slug, j]));
    const rep = reportByFile.get('jockeys.csv')!;
    for (const { data: r } of data.jockeys) {
      const cur = bySlug.get(r.slug);
      if (!cur) {
        rep.added++;
      } else if (
        cur.name !== r.name ||
        cur.nameJa !== r.name_ja ||
        cur.country !== r.country ||
        cur.noteEn !== r.note_en ||
        cur.noteJa !== r.note_ja ||
        cur.noteVi !== r.note_vi ||
        cur.sourceUrl !== r.source_url
      ) {
        rep.changed++;
      }
    }
  }

  if (data.horseJockeys) {
    const existing = await db
      .select({ horseSlug: horses.slug, jockeySlug: jockeys.slug })
      .from(horseJockeys)
      .innerJoin(horses, eq(horseJockeys.horseId, horses.id))
      .innerJoin(jockeys, eq(horseJockeys.jockeyId, jockeys.id));
    const keys = new Set(existing.map((l) => `${l.horseSlug}|${l.jockeySlug}`));
    const rep = reportByFile.get('horse-jockeys.csv')!;
    for (const { data: r } of data.horseJockeys) {
      if (!keys.has(`${r.horse_slug}|${r.jockey_slug}`)) {
        rep.added++;
      }
    }
  }

  if (data.venueEventFiles.length > 0) {
    const existing = await db
      .select({
        event: venueEvents,
        venueSlug: venues.slug,
      })
      .from(venueEvents)
      .innerJoin(venues, eq(venueEvents.venueId, venues.id));
    const eventLinks = await db
      .select({
        eventId: venueEventHorses.eventId,
        horseSlug: horses.slug,
      })
      .from(venueEventHorses)
      .innerJoin(horses, eq(venueEventHorses.horseId, horses.id));
    const linksByEvent = new Map<number, string[]>();
    for (const l of eventLinks) {
      const list = linksByEvent.get(l.eventId) ?? [];
      list.push(l.horseSlug);
      linksByEvent.set(l.eventId, list);
    }

    const byKey = new Map(
      existing.map((e) => [`${e.venueSlug}|${e.event.year}|${e.event.titleEn}`, e.event]),
    );

    for (const ef of data.venueEventFiles) {
      const rep = reportByFile.get(ef.file)!;
      for (const { data: r } of ef.rows) {
        const cur = byKey.get(`${r.venue_slug}|${r.year}|${r.title_en}`);
        if (!cur) {
          rep.added++;
          continue;
        }
        const existingHorsesSorted = (linksByEvent.get(cur.id) ?? []).slice().sort().join(';');
        const incomingHorsesSorted = [...new Set(r.horse_slugs)].sort().join(';');
        if (
          cur.onDate !== r.on_date ||
          cur.kind !== r.kind ||
          cur.titleJa !== r.title_ja ||
          cur.titleVi !== r.title_vi ||
          cur.summaryEn !== r.summary_en ||
          cur.summaryJa !== r.summary_ja ||
          cur.summaryVi !== r.summary_vi ||
          cur.bodyEn !== r.body_en ||
          cur.bodyJa !== r.body_ja ||
          cur.bodyVi !== r.body_vi ||
          cur.featured !== r.featured ||
          cur.sourceUrl !== r.source_url ||
          existingHorsesSorted !== incomingHorsesSorted
        ) {
          rep.changed++;
        }
      }
    }
  }

  return {
    files: fileReports,
    ok: !hasMissing || allowMissing,
  };
}

export async function applyImport(
  db: Db,
  data: LoadedImportData,
  allowMissing: boolean,
): Promise<ImportReport> {
  return db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    await tdb.execute(sql`SELECT pg_advisory_xact_lock(${IMPORTER_LOCK_KEY})`);

    const { fileReports, hasMissing } = await computeMissingAndValidateRefs(tdb, data);
    const reportByFile = new Map(fileReports.map((f) => [f.file, f]));

    if (hasMissing && !allowMissing) {
      if (fileReports.length > 0) {
        await tdb.insert(imports).values(
          fileReports.map((rep) => ({
            file: rep.file,
            added: 0,
            changed: 0,
            missing: rep.missing.length,
            ok: rep.missing.length === 0,
          })),
        );
      }
      return { files: fileReports, ok: false };
    }

    // 1. Venues (batched upsert)
    if (data.venues && data.venues.length > 0) {
      const rep = reportByFile.get('venues.csv')!;
      for (const batch of chunks(data.venues)) {
        const returned = await tdb
          .insert(venues)
          .values(
            batch.map(({ data: r }) => ({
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
              discipline: r.discipline,
              organiser: r.organiser,
              status: r.status,
              circumferenceM: r.circumference_m,
              sourceUrl: r.source_url,
            })),
          )
          .onConflictDoUpdate({
            target: venues.slug,
            set: {
              nameEn: sql`excluded.name_en`,
              nameJa: sql`excluded.name_ja`,
              country: sql`excluded.country`,
              region: sql`excluded.region`,
              timezone: sql`excluded.timezone`,
              lat: sql`excluded.lat`,
              lng: sql`excluded.lng`,
              surface: sql`excluded.surface`,
              direction: sql`excluded.direction`,
              discipline: sql`excluded.discipline`,
              organiser: sql`excluded.organiser`,
              status: sql`excluded.status`,
              circumferenceM: sql`excluded.circumference_m`,
              sourceUrl: sql`excluded.source_url`,
            },
            setWhere: sql`(
              ${venues.nameEn},
              ${venues.nameJa},
              ${venues.country},
              ${venues.region},
              ${venues.timezone},
              ${venues.lat},
              ${venues.lng},
              ${venues.surface},
              ${venues.direction},
              ${venues.discipline},
              ${venues.organiser},
              ${venues.status},
              ${venues.circumferenceM},
              ${venues.sourceUrl}
            ) IS DISTINCT FROM (
              excluded.name_en,
              excluded.name_ja,
              excluded.country,
              excluded.region,
              excluded.timezone,
              excluded.lat,
              excluded.lng,
              excluded.surface,
              excluded.direction,
              excluded.discipline,
              excluded.organiser,
              excluded.status,
              excluded.circumference_m,
              excluded.source_url
            )`,
          })
          .returning({ inserted: sql<boolean>`(xmax = 0)` });

        for (const row of returned) {
          if (row.inserted) rep.added++;
          else rep.changed++;
        }
      }
    }

    const allVenues = await tdb.select().from(venues);
    const venueBySlug = new Map(allVenues.map((v) => [v.slug, v]));

    // Ensure every gallop venue has the 4 standard stands (batched)
    const gallopVenues = allVenues.filter((v) => v.discipline === 'gallop');
    if (gallopVenues.length > 0) {
      const standValues = gallopVenues.flatMap((v) =>
        DEFAULT_STANDS.map((s) => ({
          venueId: v.id,
          code: s.code,
          kind: s.kind,
          capacity: s.capacity,
          covered: s.covered,
          trackView: s.trackView,
        })),
      );
      for (const batch of chunks(standValues)) {
        await tdb.insert(stands).values(batch).onConflictDoNothing();
      }
    }

    // 2. Seasons, race_series, race_days, race_day_stands, races (all batched)
    if (data.seasonFiles.length > 0) {
      const allStands = await tdb.select().from(stands);
      const standsByVenueId = new Map<number, typeof allStands>();
      for (const s of allStands) {
        const list = standsByVenueId.get(s.venueId) ?? [];
        list.push(s);
        standsByVenueId.set(s.venueId, list);
      }

      const incomingRaceKeys = new Set<string>();
      for (const sf of data.seasonFiles) {
        for (const { data: r } of sf.rows) {
          incomingRaceKeys.add(`${r.slug}|${sf.season}`);
        }
      }

      const existingRacesFull = await tdb
        .select({
          id: races.id,
          seriesId: races.seriesId,
          seriesSlug: raceSeries.slug,
          season: races.season,
          raceDayId: races.raceDayId,
          venueId: raceDays.venueId,
          onDate: raceDays.onDate,
          raceDateStatus: races.dateStatus,
          startsAt: races.startsAt,
        })
        .from(races)
        .innerJoin(raceSeries, eq(races.seriesId, raceSeries.id))
        .innerJoin(raceDays, eq(races.raceDayId, raceDays.id));

      const existingRaceByKey = new Map(
        existingRacesFull.map((r) => [`${r.seriesSlug}|${r.season}`, r]),
      );

      // Aggregate race day metadata across ALL incoming races + existing untouched races
      const dayAgg = new Map<
        string,
        {
          venueId: number;
          venueSlug: string;
          country: 'US' | 'JP';
          timezone: string;
          onDate: string;
          tentative: boolean;
          earliestIncomingStartLocal: string | null;
          earliestExistingStartsAt: Date | null;
        }
      >();
      const touchedDayKeys = new Set<string>();

      for (const sf of data.seasonFiles) {
        for (const { data: r } of sf.rows) {
          const v = venueBySlug.get(r.venue_slug)!;
          const key = `${v.id}|${r.on_date}`;
          touchedDayKeys.add(key);
          const agg = dayAgg.get(key) ?? {
            venueId: v.id,
            venueSlug: v.slug,
            country: v.country,
            timezone: v.timezone,
            onDate: r.on_date,
            tentative: false,
            earliestIncomingStartLocal: null,
            earliestExistingStartsAt: null,
          };
          if (r.date_status === 'tentative') {
            agg.tentative = true;
          }
          if (
            r.start_local !== null &&
            (agg.earliestIncomingStartLocal === null ||
              r.start_local < agg.earliestIncomingStartLocal)
          ) {
            agg.earliestIncomingStartLocal = r.start_local;
          }
          dayAgg.set(key, agg);
        }
      }

      for (const er of existingRacesFull) {
        if (incomingRaceKeys.has(`${er.seriesSlug}|${er.season}`)) continue;
        const key = `${er.venueId}|${er.onDate}`;
        if (!touchedDayKeys.has(key)) continue;
        const agg = dayAgg.get(key)!;
        if (er.raceDateStatus === 'tentative') {
          agg.tentative = true;
        }
        if (
          er.startsAt !== null &&
          (agg.earliestExistingStartsAt === null ||
            er.startsAt.getTime() < agg.earliestExistingStartsAt.getTime())
        ) {
          agg.earliestExistingStartsAt = er.startsAt;
        }
      }

      // Batched race_days upsert (NEVER updating status on conflict)
      const dayEntries = [...dayAgg.entries()];
      for (const batch of chunks(dayEntries)) {
        await tdb
          .insert(raceDays)
          .values(
            batch.map(([, agg]) => {
              const defaultTime = defaultOpeningTime(agg.country);
              const candidates = [sqlLocalTimestamp(agg.onDate, defaultTime, agg.timezone)];
              if (agg.earliestIncomingStartLocal !== null) {
                candidates.push(
                  sqlLocalTimestamp(agg.onDate, agg.earliestIncomingStartLocal, agg.timezone),
                );
              }
              if (agg.earliestExistingStartsAt !== null) {
                candidates.push(sql`${agg.earliestExistingStartsAt.toISOString()}::timestamptz`);
              }
              const firstRaceAtExpr =
                candidates.length === 1
                  ? candidates[0]!
                  : sql`LEAST(${sql.join(candidates, sql`, `)})`;
              return {
                slug: `${agg.venueSlug}-${agg.onDate}`,
                venueId: agg.venueId,
                onDate: agg.onDate,
                firstRaceAt: firstRaceAtExpr,
                timeEstimated: true,
                status: 'on_sale' as const,
                dateStatus: agg.tentative ? ('tentative' as const) : ('confirmed' as const),
              };
            }),
          )
          .onConflictDoUpdate({
            target: [raceDays.venueId, raceDays.onDate],
            set: {
              firstRaceAt: sql`excluded.first_race_at`,
              dateStatus: sql`excluded.date_status`,
            },
            setWhere: sql`(
              ${raceDays.firstRaceAt},
              ${raceDays.dateStatus}
            ) IS DISTINCT FROM (
              excluded.first_race_at,
              excluded.date_status
            )`,
          });
      }

      // Fetch IDs for touched race days in batched SELECTs
      const raceDayIdByKey = new Map<string, number>();
      const daySlugs = dayEntries.map(([, agg]) => `${agg.venueSlug}-${agg.onDate}`);
      for (const batch of chunks(daySlugs)) {
        const rows = await tdb
          .select({ id: raceDays.id, venueId: raceDays.venueId, onDate: raceDays.onDate })
          .from(raceDays)
          .where(inArray(raceDays.slug, batch));
        for (const row of rows) {
          raceDayIdByKey.set(`${row.venueId}|${row.onDate}`, row.id);
        }
      }

      // Batched demo prices (onConflictDoNothing — never overwrites admin-edited prices)
      const dayStandValues: Array<{
        raceDayId: number;
        standId: number;
        priceMinor: number;
        currency: 'USD' | 'JPY';
      }> = [];
      for (const [key, agg] of dayEntries) {
        const dayId = raceDayIdByKey.get(key)!;
        const venueStands = standsByVenueId.get(agg.venueId) ?? [];
        const pricing = DEMO_PRICES[agg.country];
        for (const s of venueStands) {
          dayStandValues.push({
            raceDayId: dayId,
            standId: s.id,
            priceMinor: pricing.prices[s.code],
            currency: pricing.currency,
          });
        }
      }
      for (const batch of chunks(dayStandValues)) {
        await tdb.insert(raceDayStands).values(batch).onConflictDoNothing();
      }

      // Deduplicate race_series across season files and capture prior names for accurate per-file diffing
      const uniqueSeries = new Map<string, { slug: string; nameEn: string; nameJa: string | null }>();
      for (const sf of data.seasonFiles) {
        for (const { data: r } of sf.rows) {
          uniqueSeries.set(r.slug, {
            slug: r.slug,
            nameEn: r.name_en,
            nameJa: r.name_ja,
          });
        }
      }

      const seriesIdBySlug = new Map<string, number>();
      const prevSeriesBySlug = new Map<string, { nameEn: string; nameJa: string | null }>();
      const seriesList = [...uniqueSeries.values()];
      for (const batch of chunks(seriesList.map((s) => s.slug))) {
        const existingSeries = await tdb
          .select({
            id: raceSeries.id,
            slug: raceSeries.slug,
            nameEn: raceSeries.nameEn,
            nameJa: raceSeries.nameJa,
          })
          .from(raceSeries)
          .where(inArray(raceSeries.slug, batch));
        for (const row of existingSeries) {
          seriesIdBySlug.set(row.slug, row.id);
          prevSeriesBySlug.set(row.slug, { nameEn: row.nameEn, nameJa: row.nameJa });
        }
      }

      for (const batch of chunks(seriesList)) {
        const returned = await tdb
          .insert(raceSeries)
          .values(batch)
          .onConflictDoUpdate({
            target: raceSeries.slug,
            set: {
              nameEn: sql`excluded.name_en`,
              nameJa: sql`excluded.name_ja`,
            },
            setWhere: sql`(
              ${raceSeries.nameEn},
              ${raceSeries.nameJa}
            ) IS DISTINCT FROM (
              excluded.name_en,
              excluded.name_ja
            )`,
          })
          .returning({
            id: raceSeries.id,
            slug: raceSeries.slug,
          });
        for (const row of returned) {
          seriesIdBySlug.set(row.slug, row.id);
        }
      }

      // Track old race days that might become empty if a race moved dates/venues
      const oldRaceDayIdsToCheck = new Set<number>();

      // Batched races upsert per season file
      for (const sf of data.seasonFiles) {
        const rep = reportByFile.get(sf.file)!;
        const seriesById = new Map<number, { nameEn: string; nameJa: string | null; slug: string }>();
        for (const { data: r } of sf.rows) {
          const v = venueBySlug.get(r.venue_slug)!;
          const raceDayId = raceDayIdByKey.get(`${v.id}|${r.on_date}`)!;
          const seriesId = seriesIdBySlug.get(r.slug)!;
          seriesById.set(seriesId, { slug: r.slug, nameEn: r.name_en, nameJa: r.name_ja });
          const existingRace = existingRaceByKey.get(`${r.slug}|${sf.season}`);
          if (existingRace && existingRace.raceDayId !== raceDayId) {
            oldRaceDayIdsToCheck.add(existingRace.raceDayId);
          }
        }

        const returnedSeriesIds = new Set<number>();
        for (const batch of chunks(sf.rows)) {
          const returned = await tdb
            .insert(races)
            .values(
              batch.map(({ data: r }) => {
                const v = venueBySlug.get(r.venue_slug)!;
                const raceDayId = raceDayIdByKey.get(`${v.id}|${r.on_date}`)!;
                const seriesId = seriesIdBySlug.get(r.slug)!;
                const startsAtValue =
                  r.start_local === null
                    ? null
                    : sqlLocalTimestamp(r.on_date, r.start_local, v.timezone);
                return {
                  seriesId,
                  raceDayId,
                  season: sf.season,
                  startsAt: startsAtValue,
                  dateStatus: r.date_status,
                  grade: r.grade,
                  obstacle: r.obstacle,
                  distanceM: r.distance_m,
                  surface: r.surface,
                  pendingGrade: r.pending_grade,
                  sourceGroup: sf.sourceGroup,
                  sourceUrl: r.source_url,
                };
              }),
            )
            .onConflictDoUpdate({
              target: [races.seriesId, races.season],
              set: {
                raceDayId: sql`excluded.race_day_id`,
                startsAt: sql`excluded.starts_at`,
                dateStatus: sql`excluded.date_status`,
                grade: sql`excluded.grade`,
                obstacle: sql`excluded.obstacle`,
                distanceM: sql`excluded.distance_m`,
                surface: sql`excluded.surface`,
                pendingGrade: sql`excluded.pending_grade`,
                sourceGroup: sql`excluded.source_group`,
                sourceUrl: sql`excluded.source_url`,
              },
              setWhere: sql`(
                ${races.raceDayId},
                ${races.startsAt},
                ${races.dateStatus},
                ${races.grade},
                ${races.obstacle},
                ${races.distanceM},
                ${races.surface},
                ${races.pendingGrade},
                ${races.sourceGroup},
                ${races.sourceUrl}
              ) IS DISTINCT FROM (
                excluded.race_day_id,
                excluded.starts_at,
                excluded.date_status,
                excluded.grade,
                excluded.obstacle,
                excluded.distance_m,
                excluded.surface,
                excluded.pending_grade,
                excluded.source_group,
                excluded.source_url
              )`,
            })
            .returning({
              seriesId: races.seriesId,
              inserted: sql<boolean>`(xmax = 0)`,
            });

          for (const row of returned) {
            returnedSeriesIds.add(row.seriesId);
            if (row.inserted) rep.added++;
            else rep.changed++;
          }
        }

        // Count series-only updates only for files whose own name differs from prior DB row
        for (const [seriesId, info] of seriesById) {
          if (returnedSeriesIds.has(seriesId)) continue;
          const prev = prevSeriesBySlug.get(info.slug);
          if (prev && (prev.nameEn !== info.nameEn || prev.nameJa !== info.nameJa)) {
            rep.changed++;
          }
        }
      }

      // Clean up empty tentative race days left behind when races moved to a new official date
      if (oldRaceDayIdsToCheck.size > 0) {
        for (const batch of chunks([...oldRaceDayIdsToCheck])) {
          await tdb.execute(sql`
            DELETE FROM race_days
            WHERE id IN (${sql.join(batch.map((id) => sql`${id}::int`), sql`, `)})
              AND date_status = 'tentative'
              AND NOT EXISTS (SELECT 1 FROM races WHERE races.race_day_id = race_days.id)
          `);
        }
      }
    }

    // 3. Horses (batched upsert)
    if (data.horses && data.horses.length > 0) {
      const rep = reportByFile.get('horses.csv')!;
      for (const batch of chunks(data.horses)) {
        const returned = await tdb
          .insert(horses)
          .values(
            batch.map(({ data: r }) => ({
              slug: r.slug,
              name: r.name,
              nameJa: r.name_ja,
              country: r.country,
              foaledYear: r.foaled_year,
              sex: r.sex,
              starts: r.starts,
              wins: r.wins,
              recordAsOf: r.record_as_of,
              active: r.active,
              legend: r.legend,
              silkPattern: r.silk_pattern,
              silkColorA: r.silk_color_a,
              silkColorB: r.silk_color_b,
              sourceUrl: r.source_url,
            })),
          )
          .onConflictDoUpdate({
            target: horses.slug,
            set: {
              name: sql`excluded.name`,
              nameJa: sql`excluded.name_ja`,
              country: sql`excluded.country`,
              foaledYear: sql`excluded.foaled_year`,
              sex: sql`excluded.sex`,
              starts: sql`excluded.starts`,
              wins: sql`excluded.wins`,
              recordAsOf: sql`excluded.record_as_of`,
              active: sql`excluded.active`,
              legend: sql`excluded.legend`,
              silkPattern: sql`excluded.silk_pattern`,
              silkColorA: sql`excluded.silk_color_a`,
              silkColorB: sql`excluded.silk_color_b`,
              sourceUrl: sql`excluded.source_url`,
            },
            setWhere: sql`(
              ${horses.name},
              ${horses.nameJa},
              ${horses.country},
              ${horses.foaledYear},
              ${horses.sex},
              ${horses.starts},
              ${horses.wins},
              ${horses.recordAsOf},
              ${horses.active},
              ${horses.legend},
              ${horses.silkPattern},
              ${horses.silkColorA},
              ${horses.silkColorB},
              ${horses.sourceUrl}
            ) IS DISTINCT FROM (
              excluded.name,
              excluded.name_ja,
              excluded.country,
              excluded.foaled_year,
              excluded.sex,
              excluded.starts,
              excluded.wins,
              excluded.record_as_of,
              excluded.active,
              excluded.legend,
              excluded.silk_pattern,
              excluded.silk_color_a,
              excluded.silk_color_b,
              excluded.source_url
            )`,
          })
          .returning({ inserted: sql<boolean>`(xmax = 0)` });

        for (const row of returned) {
          if (row.inserted) rep.added++;
          else rep.changed++;
        }
      }
    }

    const needHorses =
      (data.horseTitles && data.horseTitles.length > 0) ||
      (data.horseJockeys && data.horseJockeys.length > 0) ||
      data.venueEventFiles.length > 0;
    const horseIdBySlug = new Map<string, number>();
    if (needHorses) {
      const allHorses = await tdb.select({ id: horses.id, slug: horses.slug }).from(horses);
      for (const h of allHorses) horseIdBySlug.set(h.slug, h.id);
    }

    // 4. Horse titles (batched upsert)
    if (data.horseTitles && data.horseTitles.length > 0) {
      const rep = reportByFile.get('horse-titles.csv')!;
      for (const batch of chunks(data.horseTitles)) {
        const returned = await tdb
          .insert(horseTitles)
          .values(
            batch.map(({ data: r }) => ({
              horseId: horseIdBySlug.get(r.horse_slug)!,
              titleEn: r.title_en,
              titleJa: r.title_ja,
              titleVi: r.title_vi,
              year: r.year,
            })),
          )
          .onConflictDoUpdate({
            target: [horseTitles.horseId, horseTitles.titleEn, horseTitles.year],
            set: {
              titleJa: sql`excluded.title_ja`,
              titleVi: sql`excluded.title_vi`,
            },
            setWhere: sql`(
              ${horseTitles.titleJa},
              ${horseTitles.titleVi}
            ) IS DISTINCT FROM (
              excluded.title_ja,
              excluded.title_vi
            )`,
          })
          .returning({ inserted: sql<boolean>`(xmax = 0)` });

        for (const row of returned) {
          if (row.inserted) rep.added++;
          else rep.changed++;
        }
      }
    }

    // 5. Jockeys (batched upsert)
    if (data.jockeys && data.jockeys.length > 0) {
      const rep = reportByFile.get('jockeys.csv')!;
      for (const batch of chunks(data.jockeys)) {
        const returned = await tdb
          .insert(jockeys)
          .values(
            batch.map(({ data: r }) => ({
              slug: r.slug,
              name: r.name,
              nameJa: r.name_ja,
              country: r.country,
              noteEn: r.note_en,
              noteJa: r.note_ja,
              noteVi: r.note_vi,
              sourceUrl: r.source_url,
            })),
          )
          .onConflictDoUpdate({
            target: jockeys.slug,
            set: {
              name: sql`excluded.name`,
              nameJa: sql`excluded.name_ja`,
              country: sql`excluded.country`,
              noteEn: sql`excluded.note_en`,
              noteJa: sql`excluded.note_ja`,
              noteVi: sql`excluded.note_vi`,
              sourceUrl: sql`excluded.source_url`,
            },
            setWhere: sql`(
              ${jockeys.name},
              ${jockeys.nameJa},
              ${jockeys.country},
              ${jockeys.noteEn},
              ${jockeys.noteJa},
              ${jockeys.noteVi},
              ${jockeys.sourceUrl}
            ) IS DISTINCT FROM (
              excluded.name,
              excluded.name_ja,
              excluded.country,
              excluded.note_en,
              excluded.note_ja,
              excluded.note_vi,
              excluded.source_url
            )`,
          })
          .returning({ inserted: sql<boolean>`(xmax = 0)` });

        for (const row of returned) {
          if (row.inserted) rep.added++;
          else rep.changed++;
        }
      }
    }

    // 6. Horse-Jockey links (batched insert)
    if (data.horseJockeys && data.horseJockeys.length > 0) {
      const allJockeys = await tdb.select({ id: jockeys.id, slug: jockeys.slug }).from(jockeys);
      const jockeyIdBySlug = new Map(allJockeys.map((j) => [j.slug, j.id]));
      const rep = reportByFile.get('horse-jockeys.csv')!;
      for (const batch of chunks(data.horseJockeys)) {
        const inserted = await tdb
          .insert(horseJockeys)
          .values(
            batch.map(({ data: r }) => ({
              horseId: horseIdBySlug.get(r.horse_slug)!,
              jockeyId: jockeyIdBySlug.get(r.jockey_slug)!,
            })),
          )
          .onConflictDoNothing()
          .returning({ horseId: horseJockeys.horseId });
        rep.added += inserted.length;
      }
    }

    // 7. Venue events + horse links (batched per file)
    if (data.venueEventFiles.length > 0) {
      const touchedVenueIds = new Set<number>();
      for (const ef of data.venueEventFiles) {
        for (const { data: r } of ef.rows) {
          touchedVenueIds.add(venueBySlug.get(r.venue_slug)!.id);
        }
      }

      const eventIdByKey = new Map<string, number>();
      const touchedEventIds = new Set<number>();
      const countedEvents = new Set<number>();
      const eventFileById = new Map<number, FileImportReport>();

      for (const ef of data.venueEventFiles) {
        const rep = reportByFile.get(ef.file)!;
        for (const batch of chunks(ef.rows)) {
          const returned = await tdb
            .insert(venueEvents)
            .values(
              batch.map(({ data: r }) => ({
                venueId: venueBySlug.get(r.venue_slug)!.id,
                year: r.year,
                onDate: r.on_date,
                kind: r.kind,
                titleEn: r.title_en,
                titleJa: r.title_ja,
                titleVi: r.title_vi,
                summaryEn: r.summary_en,
                summaryJa: r.summary_ja,
                summaryVi: r.summary_vi,
                bodyEn: r.body_en,
                bodyJa: r.body_ja,
                bodyVi: r.body_vi,
                featured: r.featured,
                sourceUrl: r.source_url,
              })),
            )
            .onConflictDoUpdate({
              target: [venueEvents.venueId, venueEvents.year, venueEvents.titleEn],
              set: {
                onDate: sql`excluded.on_date`,
                kind: sql`excluded.kind`,
                titleJa: sql`excluded.title_ja`,
                titleVi: sql`excluded.title_vi`,
                summaryEn: sql`excluded.summary_en`,
                summaryJa: sql`excluded.summary_ja`,
                summaryVi: sql`excluded.summary_vi`,
                bodyEn: sql`excluded.body_en`,
                bodyJa: sql`excluded.body_ja`,
                bodyVi: sql`excluded.body_vi`,
                featured: sql`excluded.featured`,
                sourceUrl: sql`excluded.source_url`,
              },
              setWhere: sql`(
                ${venueEvents.onDate},
                ${venueEvents.kind},
                ${venueEvents.titleJa},
                ${venueEvents.titleVi},
                ${venueEvents.summaryEn},
                ${venueEvents.summaryJa},
                ${venueEvents.summaryVi},
                ${venueEvents.bodyEn},
                ${venueEvents.bodyJa},
                ${venueEvents.bodyVi},
                ${venueEvents.featured},
                ${venueEvents.sourceUrl}
              ) IS DISTINCT FROM (
                excluded.on_date,
                excluded.kind,
                excluded.title_ja,
                excluded.title_vi,
                excluded.summary_en,
                excluded.summary_ja,
                excluded.summary_vi,
                excluded.body_en,
                excluded.body_ja,
                excluded.body_vi,
                excluded.featured,
                excluded.source_url
              )`,
            })
            .returning({
              id: venueEvents.id,
              venueId: venueEvents.venueId,
              year: venueEvents.year,
              titleEn: venueEvents.titleEn,
              inserted: sql<boolean>`(xmax = 0)`,
            });

          for (const row of returned) {
            eventIdByKey.set(`${row.venueId}|${row.year}|${row.titleEn}`, row.id);
            countedEvents.add(row.id);
            if (row.inserted) rep.added++;
            else rep.changed++;
          }
        }
      }

      // Fetch any unchanged event IDs in one batched SELECT per chunk of venue IDs
      const venueIdsList = [...touchedVenueIds];
      const needLookup = data.venueEventFiles.some((ef) =>
        ef.rows.some(
          ({ data: r }) =>
            !eventIdByKey.has(`${venueBySlug.get(r.venue_slug)!.id}|${r.year}|${r.title_en}`),
        ),
      );
      if (needLookup && venueIdsList.length > 0) {
        for (const batch of chunks(venueIdsList)) {
          const rows = await tdb
            .select({
              id: venueEvents.id,
              venueId: venueEvents.venueId,
              year: venueEvents.year,
              titleEn: venueEvents.titleEn,
            })
            .from(venueEvents)
            .where(inArray(venueEvents.venueId, batch));
          for (const row of rows) {
            eventIdByKey.set(`${row.venueId}|${row.year}|${row.titleEn}`, row.id);
          }
        }
      }

      const desiredByEvent = new Map<number, Set<number>>();
      for (const ef of data.venueEventFiles) {
        const rep = reportByFile.get(ef.file)!;
        for (const { data: r } of ef.rows) {
          const venueId = venueBySlug.get(r.venue_slug)!.id;
          const eventId = eventIdByKey.get(`${venueId}|${r.year}|${r.title_en}`)!;
          touchedEventIds.add(eventId);
          eventFileById.set(eventId, rep);
          desiredByEvent.set(
            eventId,
            new Set(r.horse_slugs.map((slug) => horseIdBySlug.get(slug)!)),
          );
        }
      }

      const existingLinksByEvent = new Map<number, Set<number>>();
      for (const batch of chunks([...touchedEventIds])) {
        const rows = await tdb
          .select({ eventId: venueEventHorses.eventId, horseId: venueEventHorses.horseId })
          .from(venueEventHorses)
          .where(inArray(venueEventHorses.eventId, batch));
        for (const row of rows) {
          const set = existingLinksByEvent.get(row.eventId) ?? new Set<number>();
          set.add(row.horseId);
          existingLinksByEvent.set(row.eventId, set);
        }
      }

      const toAdd: Array<{ eventId: number; horseId: number }> = [];
      const toRemove: Array<{ eventId: number; horseId: number }> = [];
      const eventsWithLinkChanges = new Set<number>();

      for (const eventId of touchedEventIds) {
        const desired = desiredByEvent.get(eventId)!;
        const existing = existingLinksByEvent.get(eventId) ?? new Set<number>();
        for (const horseId of desired) {
          if (!existing.has(horseId)) {
            toAdd.push({ eventId, horseId });
            eventsWithLinkChanges.add(eventId);
          }
        }
        for (const horseId of existing) {
          if (!desired.has(horseId)) {
            toRemove.push({ eventId, horseId });
            eventsWithLinkChanges.add(eventId);
          }
        }
      }

      for (const batch of chunks(toAdd)) {
        await tdb.insert(venueEventHorses).values(batch).onConflictDoNothing();
      }
      for (const batch of chunks(toRemove)) {
        const pairs = batch.map((p) => sql`(${p.eventId}::int, ${p.horseId}::int)`);
        await tdb.execute(
          sql`DELETE FROM venue_event_horses WHERE (event_id, horse_id) IN (${sql.join(pairs, sql`, `)})`,
        );
      }

      for (const eventId of eventsWithLinkChanges) {
        if (!countedEvents.has(eventId)) {
          eventFileById.get(eventId)!.changed++;
        }
      }
    }

    // 8. Record import logs (batched)
    if (fileReports.length > 0) {
      await tdb.insert(imports).values(
        fileReports.map((rep) => ({
          file: rep.file,
          added: rep.added,
          changed: rep.changed,
          missing: rep.missing.length,
          ok: true,
        })),
      );
    }

    return { files: fileReports, ok: true };
  });
}
