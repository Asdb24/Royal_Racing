import { isPgId } from '@/db/int4';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { getPgErrorCode } from '@/db/error';
import { horses, venueEventHorses, venueEvents, venues } from '@/db/schema';
import type { FieldIssue } from '@/importer/errors';
import { venueEventRowSchema, type VenueEventRow } from '@/importer/rows';
import type { Result, Viewer } from '@/modules/identity';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import { recordAudit } from '../audit';
import { requireAdminFor } from '../demo-guard';
import { computeChangedFields } from './diff';
import {
  ContentRollbackError,
  zodIssuesToFieldMap,
  type AdminVenueEventRow,
  type ContentMutationError,
  type VenueEventRawInput,
} from './types';

function toEventComparable(e: AdminVenueEventRow | VenueEventRow): Record<string, unknown> {
  if ('titleEn' in e) {
    return {
      year: e.year, onDate: e.onDate, kind: e.kind,
      titleEn: e.titleEn, titleJa: e.titleJa, titleVi: e.titleVi,
      summaryEn: e.summaryEn, summaryJa: e.summaryJa, summaryVi: e.summaryVi,
      bodyEn: e.bodyEn, bodyJa: e.bodyJa, bodyVi: e.bodyVi,
      featured: e.featured, horseSlugs: [...e.horseSlugs].sort(), sourceUrl: e.sourceUrl,
    };
  }
  return {
    year: e.year, onDate: e.on_date, kind: e.kind,
    titleEn: e.title_en, titleJa: e.title_ja, titleVi: e.title_vi,
    summaryEn: e.summary_en, summaryJa: e.summary_ja, summaryVi: e.summary_vi,
    bodyEn: e.body_en, bodyJa: e.body_ja, bodyVi: e.body_vi,
    featured: e.featured, horseSlugs: [...new Set(e.horse_slugs)].sort(), sourceUrl: e.source_url,
  };
}

function mapEventRow(row: typeof venueEvents.$inferSelect, venueSlug: string, horseSlugs: string[]): AdminVenueEventRow {
  return {
    id: row.id, venueId: row.venueId, venueSlug, year: row.year, onDate: row.onDate,
    kind: row.kind, titleEn: row.titleEn, titleJa: row.titleJa, titleVi: row.titleVi,
    summaryEn: row.summaryEn, summaryJa: row.summaryJa, summaryVi: row.summaryVi,
    bodyEn: row.bodyEn, bodyJa: row.bodyJa, bodyVi: row.bodyVi,
    featured: row.featured, horseSlugs: [...horseSlugs].sort(), sourceUrl: row.sourceUrl,
    version: row.version, editedByAdminAt: row.editedByAdminAt,
  };
}

export async function loadVenueEventRowsByVenueId(db: Db, venueId: number, venueSlug: string): Promise<AdminVenueEventRow[]> {
  const rows = await db
    .select()
    .from(venueEvents)
    .where(eq(venueEvents.venueId, venueId))
    .orderBy(asc(venueEvents.year), sql`${venueEvents.onDate} ASC NULLS LAST`, asc(venueEvents.id));
  if (rows.length === 0) return [];
  const links = await db
    .select({ eventId: venueEventHorses.eventId, horseSlug: horses.slug })
    .from(venueEventHorses)
    .innerJoin(horses, eq(venueEventHorses.horseId, horses.id))
    .where(inArray(venueEventHorses.eventId, rows.map((r) => r.id)));
  const slugMap = new Map<number, string[]>();
  for (const l of links) {
    const arr = slugMap.get(l.eventId) ?? [];
    arr.push(l.horseSlug);
    slugMap.set(l.eventId, arr);
  }
  return rows.map((r) => mapEventRow(r, venueSlug, slugMap.get(r.id) ?? []));
}

export function parsePositivePgInt4(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!isPgId(num)) return null;
  return num;
}

export async function getAdminVenueEvent(
  db: Db,
  actor: Viewer | null,
  params: { venueSlug: string; eventId: number },
): Promise<Result<AdminVenueEventRow | null, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  if (!isPgId(params.eventId)) {
    return { ok: true, value: null };
  }
  const [row] = await db
    .select({ event: venueEvents, venueSlug: venues.slug })
    .from(venueEvents)
    .innerJoin(venues, eq(venueEvents.venueId, venues.id))
    .where(and(eq(venues.slug, params.venueSlug.trim()), eq(venueEvents.id, params.eventId)));
  if (!row) return { ok: true, value: null };
  const links = await db
    .select({ horseSlug: horses.slug })
    .from(venueEventHorses)
    .innerJoin(horses, eq(venueEventHorses.horseId, horses.id))
    .where(eq(venueEventHorses.eventId, row.event.id));
  return { ok: true, value: mapEventRow(row.event, row.venueSlug, links.map((l) => l.horseSlug)) };
}

async function resolveHorseIds(tdb: Db, horseSlugs: readonly string[]): Promise<Result<number[], Record<string, FieldIssue>>> {
  const unique = [...new Set(horseSlugs)];
  if (unique.length === 0) return { ok: true, value: [] };
  const rows = await tdb.select({ id: horses.id, slug: horses.slug }).from(horses).where(inArray(horses.slug, unique));
  const idBySlug = new Map(rows.map((r) => [r.slug, r.id]));
  const missing = unique.filter((s) => !idBySlug.has(s));
  if (missing.length > 0) {
    return { ok: false, error: { horse_slugs: { code: 'HORSE_SLUGS_NOT_FOUND', missing: missing.join(', ') } } };
  }
  return { ok: true, value: unique.map((s) => idBySlug.get(s)!) };
}

export async function createAdminVenueEvent(
  db: Db,
  actor: Viewer | null,
  params: { venueSlug: string; input: VenueEventRawInput },
): Promise<Result<AdminVenueEventRow, ContentMutationError<AdminVenueEventRow>>> {
  const preAuth = await requireAdminFor(db, actor, 'createVenueEventAction');
  if (!preAuth.ok) return preAuth;
  const parsed = venueEventRowSchema.safeParse({ ...params.input, venue_slug: params.venueSlug.trim() });
  if (!parsed.success) {
    return { ok: false, error: { code: 'INVALID', fields: zodIssuesToFieldMap(parsed.error) } };
  }
  const r = parsed.data;
  try {
    const created = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const auth = await lockAndVerifyActor(tdb, actor, 'admin');
      if (!auth.ok) throw new ContentRollbackError<AdminVenueEventRow>(auth.error);
      const [venue] = await tdb.select({ id: venues.id, slug: venues.slug }).from(venues).where(eq(venues.slug, r.venue_slug));
      if (!venue) throw new ContentRollbackError<AdminVenueEventRow>('NOT_FOUND');
      const horseIdsRes = await resolveHorseIds(tdb, r.horse_slugs);
      if (!horseIdsRes.ok) throw new ContentRollbackError<AdminVenueEventRow>({ code: 'INVALID', fields: horseIdsRes.error });
      const [inserted] = await tdb
        .insert(venueEvents)
        .values({
          venueId: venue.id, year: r.year, onDate: r.on_date, kind: r.kind,
          titleEn: r.title_en, titleJa: r.title_ja, titleVi: r.title_vi,
          summaryEn: r.summary_en, summaryJa: r.summary_ja, summaryVi: r.summary_vi,
          bodyEn: r.body_en, bodyJa: r.body_ja, bodyVi: r.body_vi,
          featured: r.featured, sourceUrl: r.source_url,
          version: 1, editedByAdminAt: sql`clock_timestamp()`,
        })
        .returning();
      if (horseIdsRes.value.length > 0) {
        await tdb.insert(venueEventHorses).values(horseIdsRes.value.map((horseId) => ({ eventId: inserted!.id, horseId }))).onConflictDoNothing();
      }
      await recordAudit(tdb, {
        actorId: auth.value.id,
        action: 'venue_event.create',
        entity: 'venue_event',
        entityId: String(inserted!.id),
        before: null,
        after: { venueSlug: venue.slug, ...toEventComparable(r) },
      });
      return mapEventRow(inserted!, venue.slug, r.horse_slugs);
    });
    return { ok: true, value: created };
  } catch (err) {
    if (err instanceof ContentRollbackError) return { ok: false, error: err.payload };
    if (getPgErrorCode(err) === '23505') return { ok: false, error: 'DUPLICATE_EVENT' };
    throw err;
  }
}

async function runUpdateVenueEventTx(
  tdb: Db,
  actor: Viewer | null,
  params: { venueSlug: string; eventId: number; expectedVersion: number; input: VenueEventRawInput },
): Promise<AdminVenueEventRow> {
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new ContentRollbackError<AdminVenueEventRow>(auth.error);
  const locked = await queryRows<{ id: number; venue_slug: string }>(
    tdb,
    sql`SELECT ve.id, v.slug AS venue_slug FROM venue_events ve JOIN venues v ON v.id = ve.venue_id WHERE ve.id = ${params.eventId} AND v.slug = ${params.venueSlug.trim()} FOR UPDATE OF ve`,
  );
  if (locked.length === 0) throw new ContentRollbackError<AdminVenueEventRow>('NOT_FOUND');
  const [curRow] = await tdb.select().from(venueEvents).where(eq(venueEvents.id, params.eventId));
  const curLinks = await tdb.select({ horseSlug: horses.slug }).from(venueEventHorses).innerJoin(horses, eq(venueEventHorses.horseId, horses.id)).where(eq(venueEventHorses.eventId, params.eventId));
  const current = mapEventRow(curRow!, locked[0]!.venue_slug, curLinks.map((l) => l.horseSlug));
  if (current.version !== params.expectedVersion) throw new ContentRollbackError<AdminVenueEventRow>({ code: 'STALE', current });
  const parsed = venueEventRowSchema.safeParse({ ...params.input, venue_slug: current.venueSlug });
  if (!parsed.success) throw new ContentRollbackError<AdminVenueEventRow>({ code: 'INVALID', fields: zodIssuesToFieldMap(parsed.error) });
  const r = parsed.data;
  const horseIdsRes = await resolveHorseIds(tdb, r.horse_slugs);
  if (!horseIdsRes.ok) throw new ContentRollbackError<AdminVenueEventRow>({ code: 'INVALID', fields: horseIdsRes.error });
  const diff = computeChangedFields(toEventComparable(current), toEventComparable(r));
  if (Object.keys(diff.after).length === 0) return current;
  const [saved] = await tdb.update(venueEvents).set({
    year: r.year, onDate: r.on_date, kind: r.kind,
    titleEn: r.title_en, titleJa: r.title_ja, titleVi: r.title_vi,
    summaryEn: r.summary_en, summaryJa: r.summary_ja, summaryVi: r.summary_vi,
    bodyEn: r.body_en, bodyJa: r.body_ja, bodyVi: r.body_vi,
    featured: r.featured, sourceUrl: r.source_url,
    version: current.version + 1, editedByAdminAt: sql`clock_timestamp()`,
  }).where(eq(venueEvents.id, current.id)).returning();
  await tdb.delete(venueEventHorses).where(eq(venueEventHorses.eventId, current.id));
  if (horseIdsRes.value.length > 0) {
    await tdb.insert(venueEventHorses).values(horseIdsRes.value.map((horseId) => ({ eventId: current.id, horseId }))).onConflictDoNothing();
  }
  await recordAudit(tdb, { actorId: auth.value.id, action: 'venue_event.update', entity: 'venue_event', entityId: String(current.id), before: diff.before, after: diff.after });
  return mapEventRow(saved!, current.venueSlug, r.horse_slugs);
}

export async function updateAdminVenueEvent(
  db: Db,
  actor: Viewer | null,
  params: { venueSlug: string; eventId: number; expectedVersion: number; input: VenueEventRawInput },
): Promise<Result<AdminVenueEventRow, ContentMutationError<AdminVenueEventRow>>> {
  const preAuth = await requireAdminFor(db, actor, 'updateVenueEventAction');
  if (!preAuth.ok) return preAuth;
  if (!isPgId(params.eventId)) return { ok: false, error: 'NOT_FOUND' };
  try {
    return { ok: true, value: await db.transaction((tx) => runUpdateVenueEventTx(tx as unknown as Db, actor, params)) };
  } catch (err) {
    if (err instanceof ContentRollbackError) return { ok: false, error: err.payload };
    if (getPgErrorCode(err) === '23505') return { ok: false, error: 'DUPLICATE_EVENT' };
    throw err;
  }
}
