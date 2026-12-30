import { and, asc, eq, or, sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { getPgErrorCode } from '@/db/error';
import { isPgId } from '@/db/int4';
import { escapeLikePattern } from '@/db/like';
import { raceDays, raceDayStands, venues } from '@/db/schema';
import { normalizeSearchText } from '@/db/text';
import { lockImporter } from '@/importer/lock';
import { venueRowSchema } from '@/importer/rows';
import { recalculateVenueTimezones } from '@/importer/timezone-recalc';
import { isVenueCurrencyFkError } from '@/importer/venue-currency-fk';
import { bumpVersionsAfterCountryChange } from '@/importer/venue-country-version';
import { validateVenueTransitions } from '@/importer/venue-transitions';
import { readVenues, writeVenues } from '@/importer/venues';
import type { Result, Viewer } from '@/modules/identity';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import { recordAudit } from '../audit';
import { requireAdminFor } from '../demo-guard';
import type { Country } from '../types';
import { clampPage, computeChangedFields } from './diff';
import {
  ContentRollbackError,
  zodIssuesToFieldMap,
  type AdminContentPage,
  type AdminVenueDetail,
  type AdminVenueRow,
  type ContentMutationError,
  type VenueRawInput,
  type VenueStatus,
} from './types';
import { loadVenueEventRowsByVenueId } from './venue-events';
import {
  buildVenueRowFromDb,
  normalizeParsedVenue,
  toVenueComparable,
  toVenueRowValues,
} from './venue-mappers';

const PAGE_SIZE = 25;

export async function listAdminVenues(
  db: Db,
  actor: Viewer | null,
  filter: { q?: string; country?: Country; status?: VenueStatus; page?: number } = {},
): Promise<Result<AdminContentPage<AdminVenueRow>, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;

  const conds: SQL[] = [];
  if (filter.country) conds.push(eq(venues.country, filter.country));
  if (filter.status) conds.push(eq(venues.status, filter.status));
  const q = filter.q ? normalizeSearchText(filter.q) : '';
  if (q.length > 0) {
    const pattern = `%${escapeLikePattern(q)}%`;
    conds.push(
      or(
        sql`${venues.nameEn} ILIKE ${pattern} ESCAPE '\\'`,
        sql`coalesce(${venues.nameJa}, '') ILIKE ${pattern} ESCAPE '\\'`,
        sql`${venues.slug} ILIKE ${pattern} ESCAPE '\\'`,
        sql`${venues.region} ILIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }
  const where = conds.length > 0 ? and(...conds) : undefined;
  const [countRow] = await db.select({ total: sql<number>`count(*)::int` }).from(venues).where(where);
  const total = Number(countRow?.total ?? 0);
  const { page, pages, offset } = clampPage(total, PAGE_SIZE, filter.page);
  if (total === 0) return { ok: true, value: { items: [], total: 0, page: 1, pages: 1 } };
  const rows = await db.select().from(venues).where(where).orderBy(asc(venues.nameEn), asc(venues.slug)).limit(PAGE_SIZE).offset(offset);
  return { ok: true, value: { items: rows.map(buildVenueRowFromDb), total, page, pages } };
}

export async function getAdminVenue(
  db: Db,
  actor: Viewer | null,
  slug: string,
): Promise<Result<AdminVenueDetail | null, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  const [row] = await db.select().from(venues).where(eq(venues.slug, slug.trim()));
  if (!row) return { ok: true, value: null };
  const events = await loadVenueEventRowsByVenueId(db, row.id, row.slug);
  return { ok: true, value: { ...buildVenueRowFromDb(row), events } };
}

export async function createAdminVenue(
  db: Db,
  actor: Viewer | null,
  input: VenueRawInput,
): Promise<Result<AdminVenueRow, ContentMutationError<AdminVenueRow>>> {
  const preAuth = await requireAdminFor(db, actor, 'createVenueAction');
  if (!preAuth.ok) return preAuth;
  const parsed = venueRowSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: { code: 'INVALID', fields: zodIssuesToFieldMap(parsed.error) } };
  }
  const normalized = normalizeParsedVenue(parsed.data);
  try {
    const created = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const auth = await lockAndVerifyActor(tdb, actor, 'admin');
      if (!auth.ok) throw new ContentRollbackError<AdminVenueRow>(auth.error);
      const [inserted] = await tdb
        .insert(venues)
        .values({ ...toVenueRowValues(normalized), version: 1, editedByAdminAt: sql`clock_timestamp()` })
        .returning();
      await writeVenues(
        tdb,
        null,
        { bySlug: new Map([[inserted!.slug, inserted!]]), countryBySlug: new Map([[inserted!.slug, inserted!.country]]), timezoneBySlug: new Map([[inserted!.slug, inserted!.timezone]]) },
        true,
      );
      await recordAudit(tdb, {
        actorId: auth.value.id,
        action: 'venue.create',
        entity: 'venue',
        entityId: String(inserted!.id),
        before: null,
        after: { slug: inserted!.slug, ...toVenueComparable(normalized) },
      });
      return buildVenueRowFromDb(inserted!);
    });
    return { ok: true, value: created };
  } catch (err) {
    if (err instanceof ContentRollbackError) return { ok: false, error: err.payload };
    if (getPgErrorCode(err) === '23505') return { ok: false, error: 'DUPLICATE_SLUG' };
    throw err;
  }
}

/** A new time zone moves the race days, and a new status or country depends on them. Other edits leave them alone. */
async function lockRaceDaysOfChangedVenue(tdb: Db, id: number, input: VenueRawInput): Promise<void> {
  await tdb.execute(sql`
    SELECT rd.id FROM race_days rd
    WHERE rd.status <> 'finished' AND rd.venue_id = (
      SELECT v.id FROM venues v
      WHERE v.id = ${id}::int
        AND (v.timezone <> ${input.timezone.trim()} OR v.status::text <> ${input.status.trim()} OR v.country::text <> ${input.country.trim()})
    )
    ORDER BY rd.id FOR UPDATE
  `);
}

async function runUpdateVenueTx(
  tdb: Db,
  actor: Viewer | null,
  params: { id: number; expectedVersion: number; input: VenueRawInput },
): Promise<AdminVenueRow> {
  // An import must not add race days on sale while the racecourse closes.
  await lockImporter(tdb);
  // Canonical lock order with booking/payments: race_days -> users -> venues
  await lockRaceDaysOfChangedVenue(tdb, params.id, params.input);
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new ContentRollbackError<AdminVenueRow>(auth.error);
  const lockedRows = await queryRows<{ id: number }>(tdb, sql`SELECT id FROM venues WHERE id = ${params.id} FOR UPDATE`);
  if (lockedRows.length === 0) throw new ContentRollbackError<AdminVenueRow>('NOT_FOUND');
  const [curRow] = await tdb.select().from(venues).where(eq(venues.id, params.id));
  const current = buildVenueRowFromDb(curRow!);
  if (current.version !== params.expectedVersion) {
    throw new ContentRollbackError<AdminVenueRow>({ code: 'STALE', current });
  }
  const parsed = venueRowSchema.safeParse({ ...params.input, slug: current.slug });
  if (!parsed.success) {
    throw new ContentRollbackError<AdminVenueRow>({ code: 'INVALID', fields: zodIssuesToFieldMap(parsed.error) });
  }
  const next = normalizeParsedVenue(parsed.data);
  const existingMap = await readVenues(tdb);
  const nowRow = (await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!;
  const nowIso = new Date(nowRow.now).toISOString();
  const transitionErrors = await validateVenueTransitions(
    tdb,
    { added: 0, changed: 1, missing: [], toWrite: [{ line: 1, data: next }], changedTimezoneSlugs: new Set(), changedTimezones: new Map(), adminConflicts: [] },
    existingMap,
    nowIso,
  );
  if (transitionErrors.length > 0) {
    throw new ContentRollbackError<AdminVenueRow>({
      code: 'TRANSITION_BLOCKED',
      reasons: transitionErrors.map((e) => e.issue),
    });
  }
  const diff = computeChangedFields(toVenueComparable(current), toVenueComparable(next));
  if (Object.keys(diff.after).length === 0) return current;
  const [saved] = await tdb
    .update(venues)
    .set({ ...toVenueRowValues(next), version: current.version + 1, editedByAdminAt: sql`clock_timestamp()` })
    .where(eq(venues.id, current.id))
    .returning();
  if (current.country !== next.country) await bumpVersionsAfterCountryChange(tdb, [current.slug]);
  if (current.timezone !== next.timezone) {
    await recalculateVenueTimezones(tdb, new Map([[current.slug, { oldTimezone: current.timezone, newTimezone: next.timezone }]]), new Map([[saved!.slug, saved!]]), nowIso);
  }
  await recordAudit(tdb, { actorId: auth.value.id, action: 'venue.update', entity: 'venue', entityId: String(current.id), before: diff.before, after: diff.after });
  return buildVenueRowFromDb(saved!);
}

async function buildVenueCurrencyConflict(
  db: Db,
  id: number,
  targetCountry: string,
): Promise<ContentMutationError<AdminVenueRow>> {
  const [cur] = await db
    .select({ slug: venues.slug, country: venues.country })
    .from(venues)
    .where(eq(venues.id, id));
  const [standCount] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(raceDayStands)
    .innerJoin(raceDays, eq(raceDayStands.raceDayId, raceDays.id))
    .where(eq(raceDays.venueId, id));
  const fromCountry: Country = cur?.country ?? 'JP';
  const toCountry: Country = targetCountry.trim() === 'US' ? 'US' : 'JP';
  return {
    code: 'TRANSITION_BLOCKED',
    reasons: [{
      code: 'VENUE_COUNTRY_HAS_PRICED_STANDS',
      venueSlug: cur?.slug ?? String(id),
      fromCountry,
      toCountry,
      count: Math.max(1, Number(standCount?.count ?? 0)),
    }],
  };
}

export async function updateAdminVenue(
  db: Db,
  actor: Viewer | null,
  params: { id: number; expectedVersion: number; input: VenueRawInput },
): Promise<Result<AdminVenueRow, ContentMutationError<AdminVenueRow>>> {
  const preAuth = await requireAdminFor(db, actor, 'updateVenueAction');
  if (!preAuth.ok) return preAuth;
  if (!isPgId(params.id)) return { ok: false, error: 'NOT_FOUND' };
  try {
    return { ok: true, value: await db.transaction((tx) => runUpdateVenueTx(tx as unknown as Db, actor, params)) };
  } catch (err) {
    if (err instanceof ContentRollbackError) return { ok: false, error: err.payload };
    if (isVenueCurrencyFkError(err)) {
      return { ok: false, error: await buildVenueCurrencyConflict(db, params.id, params.input.country) };
    }
    throw err;
  }
}
