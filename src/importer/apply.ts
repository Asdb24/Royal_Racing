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
  VenueEventRow,
  VenueRow,
} from './rows';

export const IMPORTER_LOCK_KEY = 728391045;

export interface LoadedSeasonFile {
  file: string;
  season: number;
  sourceGroup: SourceGroup;
  rows: ParsedCsvRow<RaceRow>[];
}

export interface LoadedImportData {
  venues: ParsedCsvRow<VenueRow>[] | null;
  seasonFiles: LoadedSeasonFile[];
  horses: ParsedCsvRow<HorseRow>[] | null;
  horseTitles: ParsedCsvRow<HorseTitleRow>[] | null;
  jockeys: ParsedCsvRow<JockeyRow>[] | null;
  horseJockeys: ParsedCsvRow<HorseJockeyRow>[] | null;
  venueEvents: ParsedCsvRow<VenueEventRow>[] | null;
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
  const existingVenues = await tx.select({ id: venues.id, slug: venues.slug }).from(venues);
  const existingVenueSlugs = new Set(existingVenues.map((v) => v.slug));
  const availableVenueSlugs = new Set(existingVenueSlugs);
  if (data.venues) {
    for (const row of data.venues) availableVenueSlugs.add(row.data.slug);
  }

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

  if (data.venueEvents) {
    for (const row of data.venueEvents) {
      if (!availableVenueSlugs.has(row.data.venue_slug)) {
        refErrors.push(
          `venue-events.csv dòng ${row.line}: venue_slug "${row.data.venue_slug}" không tồn tại`,
        );
      }
      for (const horseSlug of row.data.horse_slugs) {
        if (!availableHorseSlugs.has(horseSlug)) {
          refErrors.push(
            `venue-events.csv dòng ${row.line}: horse_slug "${horseSlug}" không tồn tại`,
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

  if (data.venueEvents) {
    const existingEvents = await tx
      .select({
        venueSlug: venues.slug,
        year: venueEvents.year,
        titleEn: venueEvents.titleEn,
      })
      .from(venueEvents)
      .innerJoin(venues, eq(venueEvents.venueId, venues.id));
    const incoming = new Set(
      data.venueEvents.map((r) => `${r.data.venue_slug}|${r.data.year}|${r.data.title_en}`),
    );
    const missing = existingEvents
      .map((e) => `${e.venueSlug}|${e.year}|${e.titleEn}`)
      .filter((k) => !incoming.has(k))
      .sort();
    fileReports.push({ file: 'venue-events.csv', added: 0, changed: 0, missing });
  }

  const hasMissing = fileReports.some((f) => f.missing.length > 0);
  return { fileReports, hasMissing };
}

export async function planImport(db: Db, data: LoadedImportData, allowMissing: boolean): Promise<ImportReport> {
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
        cur.surface !== r.surface ||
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

    for (const sf of data.seasonFiles) {
      const rep = reportByFile.get(sf.file)!;
      for (const { data: r } of sf.rows) {
        const cur = raceByKey.get(`${r.slug}|${sf.season}`);
        if (!cur) {
          rep.added++;
          continue;
        }
        const tz = venueMeta.get(r.venue_slug)!.timezone;
        let startsChanged = false;
        if (r.start_local === null) {
          startsChanged = cur.startsAt !== null;
        } else if (cur.startsAt === null) {
          startsChanged = true;
        } else {
          const check = await db.execute(
            sql`SELECT (${sqlLocalTimestamp(r.on_date, r.start_local, tz)} IS DISTINCT FROM ${cur.startsAt.toISOString()}::timestamptz) AS changed`,
          );
          const first = (check as unknown as { rows: Array<{ changed: boolean }> }).rows[0];
          startsChanged = first?.changed === true;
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
        year: horseTitles.year,
      })
      .from(horseTitles)
      .innerJoin(horses, eq(horseTitles.horseId, horses.id));
    const keys = new Set(existing.map((t) => `${t.horseSlug}|${t.titleEn}|${t.year}`));
    const rep = reportByFile.get('horse-titles.csv')!;
    for (const { data: r } of data.horseTitles) {
      if (!keys.has(`${r.horse_slug}|${r.title_en}|${r.year}`)) {
        rep.added++;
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

  if (data.venueEvents) {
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
    const rep = reportByFile.get('venue-events.csv')!;
    for (const { data: r } of data.venueEvents) {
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
      for (const rep of fileReports) {
        await tdb.insert(imports).values({
          file: rep.file,
          added: 0,
          changed: 0,
          missing: rep.missing.length,
          ok: rep.missing.length === 0,
        });
      }
      return { files: fileReports, ok: false };
    }

    // 1. Venues + default stands for gallop venues
    if (data.venues) {
      const rep = reportByFile.get('venues.csv')!;
      for (const { data: r } of data.venues) {
        const rows = await tdb
          .insert(venues)
          .values({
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
          })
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

        if (rows.length > 0) {
          if (rows[0]!.inserted) {
            rep.added++;
          } else {
            rep.changed++;
          }
        }
      }
    }

    const allVenues = await tdb.select().from(venues);
    const venueBySlug = new Map(allVenues.map((v) => [v.slug, v]));

    // Ensure every gallop venue has the 4 standard stands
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
      await tdb.insert(stands).values(standValues).onConflictDoNothing();
    }

    // 2. Seasons, race_series, race_days, race_day_stands, races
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

      // Include untouched existing races sharing any touched (venueId, onDate)
      for (const er of existingRacesFull) {
        if (incomingRaceKeys.has(`${er.seriesSlug}|${er.season}`)) {
          continue;
        }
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

      // Upsert race_days (NEVER updating status on conflict) and ensure demo prices (onConflictDoNothing)
      const raceDayIdByKey = new Map<string, number>();
      for (const [key, agg] of dayAgg) {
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
        const dateStatus = agg.tentative ? 'tentative' : 'confirmed';
        const slug = `${agg.venueSlug}-${agg.onDate}`;

        await tdb
          .insert(raceDays)
          .values({
            slug,
            venueId: agg.venueId,
            onDate: agg.onDate,
            firstRaceAt: firstRaceAtExpr,
            timeEstimated: true,
            status: 'on_sale',
            dateStatus,
          })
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

        const [dayRow] = await tdb
          .select({ id: raceDays.id })
          .from(raceDays)
          .where(and(eq(raceDays.venueId, agg.venueId), eq(raceDays.onDate, agg.onDate)));
        const dayId = dayRow!.id;
        raceDayIdByKey.set(key, dayId);

        const venueStands = standsByVenueId.get(agg.venueId) ?? [];
        if (venueStands.length > 0) {
          const pricing = DEMO_PRICES[agg.country];
          await tdb
            .insert(raceDayStands)
            .values(
              venueStands.map((s) => ({
                raceDayId: dayId,
                standId: s.id,
                priceMinor: pricing.prices[s.code],
                currency: pricing.currency,
              })),
            )
            .onConflictDoNothing();
        }
      }

      // Track old race days that might become empty if a race moved dates/venues
      const oldRaceDayIdsToCheck = new Set<number>();

      // Upsert race_series & races per season file
      for (const sf of data.seasonFiles) {
        const rep = reportByFile.get(sf.file)!;
        for (const { data: r } of sf.rows) {
          const v = venueBySlug.get(r.venue_slug)!;
          const raceDayId = raceDayIdByKey.get(`${v.id}|${r.on_date}`)!;

          const seriesRes = await tdb
            .insert(raceSeries)
            .values({
              slug: r.slug,
              nameEn: r.name_en,
              nameJa: r.name_ja,
            })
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
            .returning({ id: raceSeries.id, inserted: sql<boolean>`(xmax = 0)` });

          let seriesId: number;
          let seriesChanged = false;
          if (seriesRes.length > 0) {
            seriesId = seriesRes[0]!.id;
            seriesChanged = !seriesRes[0]!.inserted;
          } else {
            const [existingSeries] = await tdb
              .select({ id: raceSeries.id })
              .from(raceSeries)
              .where(eq(raceSeries.slug, r.slug));
            seriesId = existingSeries!.id;
          }

          const existingRace = existingRaceByKey.get(`${r.slug}|${sf.season}`);
          if (existingRace && existingRace.raceDayId !== raceDayId) {
            oldRaceDayIdsToCheck.add(existingRace.raceDayId);
          }

          const startsAtValue =
            r.start_local === null
              ? null
              : sqlLocalTimestamp(r.on_date, r.start_local, v.timezone);

          const raceRes = await tdb
            .insert(races)
            .values({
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
            })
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
            .returning({ inserted: sql<boolean>`(xmax = 0)` });

          if (raceRes.length > 0) {
            if (raceRes[0]!.inserted) {
              rep.added++;
            } else {
              rep.changed++;
            }
          } else if (seriesChanged) {
            rep.changed++;
          }
        }
      }

      // Clean up empty tentative race days left behind when races moved to a new official date
      for (const oldDayId of oldRaceDayIdsToCheck) {
        const remaining = await tdb
          .select({ id: races.id })
          .from(races)
          .where(eq(races.raceDayId, oldDayId))
          .limit(1);
        if (remaining.length === 0) {
          await tdb
            .delete(raceDays)
            .where(and(eq(raceDays.id, oldDayId), eq(raceDays.dateStatus, 'tentative')));
        }
      }
    }

    // 3. Horses
    if (data.horses) {
      const rep = reportByFile.get('horses.csv')!;
      for (const { data: r } of data.horses) {
        const rows = await tdb
          .insert(horses)
          .values({
            slug: r.slug,
            name: r.name,
            nameJa: r.name_ja,
            country: r.country,
            foaledYear: r.foaled_year,
            sex: r.sex,
            starts: r.starts,
            wins: r.wins,
            active: r.active,
            legend: r.legend,
            silkPattern: r.silk_pattern,
            silkColorA: r.silk_color_a,
            silkColorB: r.silk_color_b,
            sourceUrl: r.source_url,
          })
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
              excluded.active,
              excluded.legend,
              excluded.silk_pattern,
              excluded.silk_color_a,
              excluded.silk_color_b,
              excluded.source_url
            )`,
          })
          .returning({ inserted: sql<boolean>`(xmax = 0)` });

        if (rows.length > 0) {
          if (rows[0]!.inserted) rep.added++;
          else rep.changed++;
        }
      }
    }

    const allHorses = await tdb.select({ id: horses.id, slug: horses.slug }).from(horses);
    const horseIdBySlug = new Map(allHorses.map((h) => [h.slug, h.id]));

    // 4. Horse titles
    if (data.horseTitles) {
      const rep = reportByFile.get('horse-titles.csv')!;
      for (const { data: r } of data.horseTitles) {
        const inserted = await tdb
          .insert(horseTitles)
          .values({
            horseId: horseIdBySlug.get(r.horse_slug)!,
            titleEn: r.title_en,
            year: r.year,
          })
          .onConflictDoNothing()
          .returning({ id: horseTitles.id });
        if (inserted.length > 0) rep.added++;
      }
    }

    // 5. Jockeys
    if (data.jockeys) {
      const rep = reportByFile.get('jockeys.csv')!;
      for (const { data: r } of data.jockeys) {
        const rows = await tdb
          .insert(jockeys)
          .values({
            slug: r.slug,
            name: r.name,
            nameJa: r.name_ja,
            country: r.country,
            noteEn: r.note_en,
            noteJa: r.note_ja,
            noteVi: r.note_vi,
            sourceUrl: r.source_url,
          })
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

        if (rows.length > 0) {
          if (rows[0]!.inserted) rep.added++;
          else rep.changed++;
        }
      }
    }

    const allJockeys = await tdb.select({ id: jockeys.id, slug: jockeys.slug }).from(jockeys);
    const jockeyIdBySlug = new Map(allJockeys.map((j) => [j.slug, j.id]));

    // 6. Horse-Jockey links
    if (data.horseJockeys) {
      const rep = reportByFile.get('horse-jockeys.csv')!;
      for (const { data: r } of data.horseJockeys) {
        const inserted = await tdb
          .insert(horseJockeys)
          .values({
            horseId: horseIdBySlug.get(r.horse_slug)!,
            jockeyId: jockeyIdBySlug.get(r.jockey_slug)!,
          })
          .onConflictDoNothing()
          .returning({ horseId: horseJockeys.horseId });
        if (inserted.length > 0) rep.added++;
      }
    }

    // 7. Venue events + horse links
    if (data.venueEvents) {
      const rep = reportByFile.get('venue-events.csv')!;
      for (const { data: r } of data.venueEvents) {
        const venueId = venueBySlug.get(r.venue_slug)!.id;
        const rows = await tdb
          .insert(venueEvents)
          .values({
            venueId,
            year: r.year,
            onDate: r.on_date,
            kind: r.kind,
            titleEn: r.title_en,
            titleJa: r.title_ja,
            titleVi: r.title_vi,
            bodyEn: r.body_en,
            bodyJa: r.body_ja,
            bodyVi: r.body_vi,
            featured: r.featured,
            sourceUrl: r.source_url,
          })
          .onConflictDoUpdate({
            target: [venueEvents.venueId, venueEvents.year, venueEvents.titleEn],
            set: {
              onDate: sql`excluded.on_date`,
              kind: sql`excluded.kind`,
              titleJa: sql`excluded.title_ja`,
              titleVi: sql`excluded.title_vi`,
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
              excluded.body_en,
              excluded.body_ja,
              excluded.body_vi,
              excluded.featured,
              excluded.source_url
            )`,
          })
          .returning({ id: venueEvents.id, inserted: sql<boolean>`(xmax = 0)` });

        let eventId: number;
        let eventInserted = false;
        let eventChanged = false;
        if (rows.length > 0) {
          eventId = rows[0]!.id;
          eventInserted = rows[0]!.inserted;
          eventChanged = !rows[0]!.inserted;
        } else {
          const [existingEvent] = await tdb
            .select({ id: venueEvents.id })
            .from(venueEvents)
            .where(
              and(
                eq(venueEvents.venueId, venueId),
                eq(venueEvents.year, r.year),
                eq(venueEvents.titleEn, r.title_en),
              ),
            );
          eventId = existingEvent!.id;
        }

        const desiredHorseIds = [...new Set(r.horse_slugs.map((s) => horseIdBySlug.get(s)!))];
        const existingLinks = await tdb
          .select({ horseId: venueEventHorses.horseId })
          .from(venueEventHorses)
          .where(eq(venueEventHorses.eventId, eventId));
        const existingSet = new Set(existingLinks.map((l) => l.horseId));
        const desiredSet = new Set(desiredHorseIds);

        const toAdd = desiredHorseIds.filter((id) => !existingSet.has(id));
        const toRemove = existingLinks
          .map((l) => l.horseId)
          .filter((id) => !desiredSet.has(id));

        if (toAdd.length > 0) {
          await tdb
            .insert(venueEventHorses)
            .values(toAdd.map((horseId) => ({ eventId, horseId })))
            .onConflictDoNothing();
        }
        if (toRemove.length > 0) {
          await tdb
            .delete(venueEventHorses)
            .where(
              and(
                eq(venueEventHorses.eventId, eventId),
                inArray(venueEventHorses.horseId, toRemove),
              ),
            );
        }

        if (eventInserted) {
          rep.added++;
        } else if (eventChanged || toAdd.length > 0 || toRemove.length > 0) {
          rep.changed++;
        }
      }
    }

    // 8. Record import logs
    for (const rep of fileReports) {
      await tdb.insert(imports).values({
        file: rep.file,
        added: rep.added,
        changed: rep.changed,
        missing: rep.missing.length,
        ok: true,
      });
    }

    return { files: fileReports, ok: true };
  });
}
