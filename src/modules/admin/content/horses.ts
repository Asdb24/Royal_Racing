import { and, asc, eq, or, sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { getPgErrorCode } from '@/db/error';
import { isPgId } from '@/db/int4';
import { escapeLikePattern } from '@/db/like';
import { horses } from '@/db/schema';
import { normalizeSearchText } from '@/db/text';
import { horseRowSchema, type HorseRow } from '@/importer/rows';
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
  type AdminHorseRow,
  type ContentMutationError,
  type HorseRawInput,
} from './types';

const PAGE_SIZE = 25;

function normalizeHorse(r: HorseRow): HorseRow {
  const nameJa = r.name_ja === null ? null : normalizeSearchText(r.name_ja);
  return { ...r, name: normalizeSearchText(r.name), name_ja: nameJa && nameJa.length > 0 ? nameJa : null };
}

function toHorseComparable(h: AdminHorseRow | HorseRow): Record<string, unknown> {
  if ('foaledYear' in h) {
    return {
      name: h.name, nameJa: h.nameJa, country: h.country, foaledYear: h.foaledYear,
      sex: h.sex, starts: h.starts, wins: h.wins, recordAsOf: h.recordAsOf,
      active: h.active, legend: h.legend, silkPattern: h.silkPattern,
      silkColorA: h.silkColorA, silkColorB: h.silkColorB, sourceUrl: h.sourceUrl,
    };
  }
  return {
    name: h.name, nameJa: h.name_ja, country: h.country, foaledYear: h.foaled_year,
    sex: h.sex, starts: h.starts, wins: h.wins, recordAsOf: h.record_as_of,
    active: h.active, legend: h.legend, silkPattern: h.silk_pattern,
    silkColorA: h.silk_color_a, silkColorB: h.silk_color_b, sourceUrl: h.source_url,
  };
}

function mapHorseRow(row: typeof horses.$inferSelect): AdminHorseRow {
  return {
    id: row.id, slug: row.slug, name: row.name, nameJa: row.nameJa,
    country: row.country, foaledYear: row.foaledYear, sex: row.sex,
    starts: row.starts, wins: row.wins, recordAsOf: row.recordAsOf,
    active: row.active, legend: row.legend, silkPattern: row.silkPattern,
    silkColorA: row.silkColorA, silkColorB: row.silkColorB, sourceUrl: row.sourceUrl,
    version: row.version, editedByAdminAt: row.editedByAdminAt,
  };
}

export async function listAdminHorses(
  db: Db,
  actor: Viewer | null,
  filter: { q?: string; country?: Country; legend?: boolean; page?: number } = {},
): Promise<Result<AdminContentPage<AdminHorseRow>, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  const conds: SQL[] = [];
  if (filter.country) conds.push(eq(horses.country, filter.country));
  if (filter.legend !== undefined) conds.push(eq(horses.legend, filter.legend));
  const q = filter.q ? normalizeSearchText(filter.q) : '';
  if (q.length > 0) {
    const pattern = `%${escapeLikePattern(q)}%`;
    conds.push(
      or(
        sql`${horses.name} ILIKE ${pattern} ESCAPE '\\'`,
        sql`coalesce(${horses.nameJa}, '') ILIKE ${pattern} ESCAPE '\\'`,
        sql`${horses.slug} ILIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }
  const where = conds.length > 0 ? and(...conds) : undefined;
  const [countRow] = await db.select({ total: sql<number>`count(*)::int` }).from(horses).where(where);
  const total = Number(countRow?.total ?? 0);
  const { page, pages, offset } = clampPage(total, PAGE_SIZE, filter.page);
  if (total === 0) return { ok: true, value: { items: [], total: 0, page: 1, pages: 1 } };
  const rows = await db.select().from(horses).where(where).orderBy(asc(horses.name), asc(horses.slug)).limit(PAGE_SIZE).offset(offset);
  return { ok: true, value: { items: rows.map(mapHorseRow), total, page, pages } };
}

export async function getAdminHorse(
  db: Db,
  actor: Viewer | null,
  slug: string,
): Promise<Result<AdminHorseRow | null, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  const [row] = await db.select().from(horses).where(eq(horses.slug, slug.trim()));
  return { ok: true, value: row ? mapHorseRow(row) : null };
}

export async function createAdminHorse(
  db: Db,
  actor: Viewer | null,
  input: HorseRawInput,
): Promise<Result<AdminHorseRow, ContentMutationError<AdminHorseRow>>> {
  const preAuth = await requireAdminFor(db, actor, 'createHorseAction');
  if (!preAuth.ok) return preAuth;
  const parsed = horseRowSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: { code: 'INVALID', fields: zodIssuesToFieldMap(parsed.error) } };
  }
  const r = normalizeHorse(parsed.data);
  try {
    const created = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const auth = await lockAndVerifyActor(tdb, actor, 'admin');
      if (!auth.ok) throw new ContentRollbackError<AdminHorseRow>(auth.error);
      const [inserted] = await tdb
        .insert(horses)
        .values({
          slug: r.slug, name: r.name, nameJa: r.name_ja, country: r.country,
          foaledYear: r.foaled_year, sex: r.sex, starts: r.starts, wins: r.wins,
          recordAsOf: r.record_as_of, active: r.active, legend: r.legend,
          silkPattern: r.silk_pattern, silkColorA: r.silk_color_a, silkColorB: r.silk_color_b,
          sourceUrl: r.source_url, version: 1, editedByAdminAt: sql`clock_timestamp()`,
        })
        .returning();
      await recordAudit(tdb, {
        actorId: auth.value.id,
        action: 'horse.create',
        entity: 'horse',
        entityId: String(inserted!.id),
        before: null,
        after: { slug: r.slug, ...toHorseComparable(r) },
      });
      return mapHorseRow(inserted!);
    });
    return { ok: true, value: created };
  } catch (err) {
    if (err instanceof ContentRollbackError) return { ok: false, error: err.payload };
    if (getPgErrorCode(err) === '23505') return { ok: false, error: 'DUPLICATE_SLUG' };
    throw err;
  }
}

export async function updateAdminHorse(
  db: Db,
  actor: Viewer | null,
  params: { id: number; expectedVersion: number; input: HorseRawInput },
): Promise<Result<AdminHorseRow, ContentMutationError<AdminHorseRow>>> {
  const preAuth = await requireAdminFor(db, actor, 'updateHorseAction');
  if (!preAuth.ok) return preAuth;
  if (!isPgId(params.id)) return { ok: false, error: 'NOT_FOUND' };
  try {
    const updated = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const auth = await lockAndVerifyActor(tdb, actor, 'admin');
      if (!auth.ok) throw new ContentRollbackError<AdminHorseRow>(auth.error);
      const locked = await queryRows<{ id: number }>(tdb, sql`SELECT id FROM horses WHERE id = ${params.id} FOR UPDATE`);
      if (locked.length === 0) throw new ContentRollbackError<AdminHorseRow>('NOT_FOUND');
      const [curRow] = await tdb.select().from(horses).where(eq(horses.id, params.id));
      const current = mapHorseRow(curRow!);
      if (current.version !== params.expectedVersion) {
        throw new ContentRollbackError<AdminHorseRow>({ code: 'STALE', current });
      }
      const parsed = horseRowSchema.safeParse({ ...params.input, slug: current.slug });
      if (!parsed.success) {
        throw new ContentRollbackError<AdminHorseRow>({ code: 'INVALID', fields: zodIssuesToFieldMap(parsed.error) });
      }
      const r = normalizeHorse(parsed.data);
      const diff = computeChangedFields(toHorseComparable(current), toHorseComparable(r));
      if (Object.keys(diff.after).length === 0) return current;
      const [saved] = await tdb
        .update(horses)
        .set({
          name: r.name, nameJa: r.name_ja, country: r.country,
          foaledYear: r.foaled_year, sex: r.sex, starts: r.starts, wins: r.wins,
          recordAsOf: r.record_as_of, active: r.active, legend: r.legend,
          silkPattern: r.silk_pattern, silkColorA: r.silk_color_a, silkColorB: r.silk_color_b,
          sourceUrl: r.source_url, version: current.version + 1, editedByAdminAt: sql`clock_timestamp()`,
        })
        .where(eq(horses.id, current.id))
        .returning();
      await recordAudit(tdb, {
        actorId: auth.value.id,
        action: 'horse.update',
        entity: 'horse',
        entityId: String(current.id),
        before: diff.before,
        after: diff.after,
      });
      return mapHorseRow(saved!);
    });
    return { ok: true, value: updated };
  } catch (err) {
    if (err instanceof ContentRollbackError) return { ok: false, error: err.payload };
    throw err;
  }
}
