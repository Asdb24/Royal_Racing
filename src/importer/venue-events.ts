import { eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { horses, venueEventHorses, venueEvents, venues } from '@/db/schema';
import { chunks } from './batch';
import type { ParsedCsvRow } from './csv';
import type { ImporterIssue } from './errors';
import { throwImporterIssues } from './format-vi';
import type { VenueEventRow } from './rows';
import type { AdminEditConflict, FileImportReport, LoadedVenueEventFile } from './types';
import { findEventRenameErrors } from './venue-event-rename';
import type { VenueRecord } from './venues';

export type VenueEventRecord = typeof venueEvents.$inferSelect;

export interface ExistingVenueEvents {
  byKey: Map<string, VenueEventRecord>;
  countryByKey: Map<string, 'US' | 'JP'>;
  venueSlugByKey: Map<string, string>;
  horseSlugsByEventId: Map<number, Set<string>>;
}

export interface VenueEventLinkSync {
  key: string;
  toAddSlugs: string[];
  toRemoveSlugs: string[];
}

export interface VenueEventFilePlan {
  report: FileImportReport;
  eventsToUpsert: ParsedCsvRow<VenueEventRow>[];
}

export interface VenueEventPlan {
  filePlans: VenueEventFilePlan[];
  linkSyncs: VenueEventLinkSync[];
  adminConflicts: AdminEditConflict[];
}

const EVENT_UPDATE_SET = {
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
  version: sql`${venueEvents.version} + 1`,
  editedByAdminAt: sql`NULL`,
};

function eventKey(venueSlug: string, year: number, titleEn: string): string {
  return `${venueSlug}|${year}|${titleEn}`;
}

function expectedCountry(file: string): 'US' | 'JP' {
  return file === 'venue-events-us.csv' ? 'US' : 'JP';
}

function isEventChanged(cur: VenueEventRecord, r: VenueEventRow): boolean {
  return (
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
    cur.sourceUrl !== r.source_url
  );
}

function toEventValues(r: VenueEventRow, venueId: number) {
  return {
    venueId, year: r.year, onDate: r.on_date, kind: r.kind,
    titleEn: r.title_en, titleJa: r.title_ja, titleVi: r.title_vi,
    summaryEn: r.summary_en, summaryJa: r.summary_ja, summaryVi: r.summary_vi,
    bodyEn: r.body_en, bodyJa: r.body_ja, bodyVi: r.body_vi,
    featured: r.featured, sourceUrl: r.source_url,
  };
}

export async function readVenueEvents(db: Db): Promise<ExistingVenueEvents> {
  const existing = await db
    .select({ event: venueEvents, venueSlug: venues.slug, country: venues.country })
    .from(venueEvents)
    .innerJoin(venues, eq(venueEvents.venueId, venues.id));

  const links = await db
    .select({ eventId: venueEventHorses.eventId, horseSlug: horses.slug })
    .from(venueEventHorses)
    .innerJoin(horses, eq(venueEventHorses.horseId, horses.id));

  const byKey = new Map<string, VenueEventRecord>();
  const countryByKey = new Map<string, 'US' | 'JP'>();
  const venueSlugByKey = new Map<string, string>();
  for (const row of existing) {
    const key = eventKey(row.venueSlug, row.event.year, row.event.titleEn);
    byKey.set(key, row.event);
    countryByKey.set(key, row.country);
    venueSlugByKey.set(key, row.venueSlug);
  }

  const horseSlugsByEventId = new Map<number, Set<string>>();
  for (const link of links) {
    const set = horseSlugsByEventId.get(link.eventId) ?? new Set<string>();
    set.add(link.horseSlug);
    horseSlugsByEventId.set(link.eventId, set);
  }
  return { byKey, countryByKey, venueSlugByKey, horseSlugsByEventId };
}

export function validateVenueEventRefs(
  files: readonly LoadedVenueEventFile[],
  venueCountryBySlug: ReadonlyMap<string, 'US' | 'JP'>,
  availableHorseSlugs: ReadonlySet<string>,
): ImporterIssue[] {
  const issues: ImporterIssue[] = [];
  for (const ef of files) {
    const target = expectedCountry(ef.file);
    for (const row of ef.rows) {
      const country = venueCountryBySlug.get(row.data.venue_slug);
      if (!country) {
        issues.push({ code: 'VENUE_NOT_FOUND', file: ef.file, line: row.line, venueSlug: row.data.venue_slug });
      } else if (country !== target) {
        issues.push({ code: 'VENUE_COUNTRY_MISMATCH', file: ef.file, line: row.line, venueSlug: row.data.venue_slug, actual: country, expected: target });
      }
      for (const horseSlug of row.data.horse_slugs) {
        if (!availableHorseSlugs.has(horseSlug)) {
          issues.push({ code: 'HORSE_NOT_FOUND', file: ef.file, line: row.line, horseSlug });
        }
      }
    }
  }
  return issues;
}

export function planVenueEvents(
  existing: ExistingVenueEvents,
  files: readonly LoadedVenueEventFile[],
  opts?: { retireMissing?: boolean; overwriteAdminEdits?: boolean; keepExisting?: boolean },
): VenueEventPlan {
  const filePlans: VenueEventFilePlan[] = [];
  const linkSyncs: VenueEventLinkSync[] = [];
  const renameIssues: ImporterIssue[] = [];
  const adminConflicts: AdminEditConflict[] = [];

  for (const ef of files) {
    const target = expectedCountry(ef.file);
    const incomingKeys = new Set(ef.rows.map((r) => eventKey(r.data.venue_slug, r.data.year, r.data.title_en)));
    const missing = [...existing.byKey.keys()]
      .filter((k) => existing.countryByKey.get(k) === target && !incomingKeys.has(k))
      .sort();
    if (!opts?.retireMissing && !opts?.keepExisting) {
      renameIssues.push(...findEventRenameErrors(ef, existing, missing));
    }

    const eventsToUpsert: ParsedCsvRow<VenueEventRow>[] = [];
    let added = 0;
    let changed = 0;
    for (const entry of ef.rows) {
      const r = entry.data;
      const key = eventKey(r.venue_slug, r.year, r.title_en);
      const cur = existing.byKey.get(key);
      const desired = new Set(r.horse_slugs);
      if (!cur) {
        added++;
        eventsToUpsert.push(entry);
        if (desired.size > 0) linkSyncs.push({ key, toAddSlugs: [...desired], toRemoveSlugs: [] });
        continue;
      }
      const prev = existing.horseSlugsByEventId.get(cur.id) ?? new Set<string>();
      const toAddSlugs = [...desired].filter((s) => !prev.has(s));
      const toRemoveSlugs = [...prev].filter((s) => !desired.has(s));
      const linksChanged = toAddSlugs.length > 0 || toRemoveSlugs.length > 0;
      const fieldsChanged = isEventChanged(cur, r);
      if ((fieldsChanged || linksChanged) && cur.editedByAdminAt !== null && !opts?.overwriteAdminEdits) {
        adminConflicts.push({ file: ef.file, line: entry.line, key, table: 'venue_events' });
        continue;
      }
      if (fieldsChanged || (linksChanged && cur.editedByAdminAt !== null && opts?.overwriteAdminEdits)) eventsToUpsert.push(entry);
      if (linksChanged) linkSyncs.push({ key, toAddSlugs, toRemoveSlugs });
      if (fieldsChanged || linksChanged) changed++;
    }
    filePlans.push({ report: { file: ef.file, added, changed, missing }, eventsToUpsert });
  }
  if (renameIssues.length > 0) {
    throwImporterIssues(renameIssues);
  }
  return { filePlans, linkSyncs, adminConflicts };
}

async function upsertVenueEvents(
  tx: Db,
  plan: VenueEventPlan,
  existing: ExistingVenueEvents,
  venueBySlug: ReadonlyMap<string, VenueRecord>,
): Promise<Map<string, number>> {
  const eventIdByKey = new Map<string, number>();
  for (const [key, event] of existing.byKey) eventIdByKey.set(key, event.id);
  const venueSlugById = new Map<number, string>();
  for (const [slug, venue] of venueBySlug) venueSlugById.set(venue.id, slug);

  const allToUpsert = plan.filePlans.flatMap((fp) => fp.eventsToUpsert);
  for (const batch of chunks(allToUpsert)) {
    const returned = await tx
      .insert(venueEvents)
      .values(batch.map(({ data: r }) => toEventValues(r, venueBySlug.get(r.venue_slug)!.id)))
      .onConflictDoUpdate({
        target: [venueEvents.venueId, venueEvents.year, venueEvents.titleEn],
        set: EVENT_UPDATE_SET,
      })
      .returning({
        id: venueEvents.id,
        venueId: venueEvents.venueId,
        year: venueEvents.year,
        titleEn: venueEvents.titleEn,
      });

    for (const row of returned) {
      eventIdByKey.set(eventKey(venueSlugById.get(row.venueId)!, row.year, row.titleEn), row.id);
    }
  }
  return eventIdByKey;
}

async function syncVenueEventHorses(
  tx: Db,
  linkSyncs: readonly VenueEventLinkSync[],
  eventIdByKey: ReadonlyMap<string, number>,
  horseIdBySlug: ReadonlyMap<string, number>,
): Promise<void> {
  if (linkSyncs.length === 0) return;
  const toAdd: Array<{ eventId: number; horseId: number }> = [];
  const toRemove: Array<{ eventId: number; horseId: number }> = [];
  for (const sync of linkSyncs) {
    const eventId = eventIdByKey.get(sync.key)!;
    for (const slug of sync.toAddSlugs) toAdd.push({ eventId, horseId: horseIdBySlug.get(slug)! });
    for (const slug of sync.toRemoveSlugs) toRemove.push({ eventId, horseId: horseIdBySlug.get(slug)! });
  }
  for (const batch of chunks(toAdd)) {
    await tx.insert(venueEventHorses).values(batch).onConflictDoNothing();
  }
  for (const batch of chunks(toRemove)) {
    const pairs = batch.map((p) => sql`(${p.eventId}::int, ${p.horseId}::int)`);
    await tx.execute(
      sql`DELETE FROM venue_event_horses WHERE (event_id, horse_id) IN (${sql.join(pairs, sql`, `)})`,
    );
  }
}

export async function writeVenueEvents(
  tx: Db,
  plan: VenueEventPlan,
  existing: ExistingVenueEvents,
  venueBySlug: ReadonlyMap<string, VenueRecord>,
  horseIdBySlug: ReadonlyMap<string, number>,
): Promise<void> {
  const eventIdByKey = await upsertVenueEvents(tx, plan, existing, venueBySlug);
  await syncVenueEventHorses(tx, plan.linkSyncs, eventIdByKey, horseIdBySlug);
}
