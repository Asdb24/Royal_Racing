import { and, asc, eq, or, sql, type SQL } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { getPgErrorCode } from '@/db/error';
import { isPgId } from '@/db/int4';
import { escapeLikePattern } from '@/db/like';
import { jockeys } from '@/db/schema';
import { normalizeSearchText } from '@/db/text';
import { jockeyRowSchema, type JockeyRow } from '@/importer/rows';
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
  type AdminJockeyRow,
  type ContentMutationError,
  type JockeyRawInput,
} from './types';

const PAGE_SIZE = 25;

function normalizeJockey(r: JockeyRow): JockeyRow {
  const nameJa = r.name_ja === null ? null : normalizeSearchText(r.name_ja);
  return { ...r, name: normalizeSearchText(r.name), name_ja: nameJa && nameJa.length > 0 ? nameJa : null };
}

function toJockeyComparable(j: AdminJockeyRow | JockeyRow): Record<string, unknown> {
  if ('noteEn' in j) {
    return {
      name: j.name, nameJa: j.nameJa, country: j.country,
      noteEn: j.noteEn, noteJa: j.noteJa, noteVi: j.noteVi, sourceUrl: j.sourceUrl,
    };
  }
  return {
    name: j.name, nameJa: j.name_ja, country: j.country,
    noteEn: j.note_en, noteJa: j.note_ja, noteVi: j.note_vi, sourceUrl: j.source_url,
  };
}

function mapJockeyRow(row: typeof jockeys.$inferSelect): AdminJockeyRow {
  return {
    id: row.id, slug: row.slug, name: row.name, nameJa: row.nameJa,
    country: row.country, noteEn: row.noteEn, noteJa: row.noteJa, noteVi: row.noteVi,
    sourceUrl: row.sourceUrl, version: row.version, editedByAdminAt: row.editedByAdminAt,
  };
}

export async function listAdminJockeys(
  db: Db,
  actor: Viewer | null,
  filter: { q?: string; country?: Country; page?: number } = {},
): Promise<Result<AdminContentPage<AdminJockeyRow>, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  const conds: SQL[] = [];
  if (filter.country) conds.push(eq(jockeys.country, filter.country));
  const q = filter.q ? normalizeSearchText(filter.q) : '';
  if (q.length > 0) {
    const pattern = `%${escapeLikePattern(q)}%`;
    conds.push(
      or(
        sql`${jockeys.name} ILIKE ${pattern} ESCAPE '\\'`,
        sql`coalesce(${jockeys.nameJa}, '') ILIKE ${pattern} ESCAPE '\\'`,
        sql`${jockeys.slug} ILIKE ${pattern} ESCAPE '\\'`,
      )!,
    );
  }
  const where = conds.length > 0 ? and(...conds) : undefined;
  const [countRow] = await db.select({ total: sql<number>`count(*)::int` }).from(jockeys).where(where);
  const total = Number(countRow?.total ?? 0);
  const { page, pages, offset } = clampPage(total, PAGE_SIZE, filter.page);
  if (total === 0) return { ok: true, value: { items: [], total: 0, page: 1, pages: 1 } };
  const rows = await db.select().from(jockeys).where(where).orderBy(asc(jockeys.name), asc(jockeys.slug)).limit(PAGE_SIZE).offset(offset);
  return { ok: true, value: { items: rows.map(mapJockeyRow), total, page, pages } };
}

export async function getAdminJockey(
  db: Db,
  actor: Viewer | null,
  slug: string,
): Promise<Result<AdminJockeyRow | null, 'UNAUTHENTICATED' | 'FORBIDDEN'>> {
  const auth = await requireActor(db, actor, 'admin');
  if (!auth.ok) return auth;
  const [row] = await db.select().from(jockeys).where(eq(jockeys.slug, slug.trim()));
  return { ok: true, value: row ? mapJockeyRow(row) : null };
}

export async function createAdminJockey(
  db: Db,
  actor: Viewer | null,
  input: JockeyRawInput,
): Promise<Result<AdminJockeyRow, ContentMutationError<AdminJockeyRow>>> {
  const preAuth = await requireAdminFor(db, actor, 'createJockeyAction');
  if (!preAuth.ok) return preAuth;
  const parsed = jockeyRowSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: { code: 'INVALID', fields: zodIssuesToFieldMap(parsed.error) } };
  }
  const r = normalizeJockey(parsed.data);
  try {
    const created = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const auth = await lockAndVerifyActor(tdb, actor, 'admin');
      if (!auth.ok) throw new ContentRollbackError<AdminJockeyRow>(auth.error);
      const [inserted] = await tdb
        .insert(jockeys)
        .values({
          slug: r.slug, name: r.name, nameJa: r.name_ja, country: r.country,
          noteEn: r.note_en, noteJa: r.note_ja, noteVi: r.note_vi,
          sourceUrl: r.source_url, version: 1, editedByAdminAt: sql`clock_timestamp()`,
        })
        .returning();
      await recordAudit(tdb, {
        actorId: auth.value.id,
        action: 'jockey.create',
        entity: 'jockey',
        entityId: String(inserted!.id),
        before: null,
        after: { slug: r.slug, ...toJockeyComparable(r) },
      });
      return mapJockeyRow(inserted!);
    });
    return { ok: true, value: created };
  } catch (err) {
    if (err instanceof ContentRollbackError) return { ok: false, error: err.payload };
    if (getPgErrorCode(err) === '23505') return { ok: false, error: 'DUPLICATE_SLUG' };
    throw err;
  }
}

export async function updateAdminJockey(
  db: Db,
  actor: Viewer | null,
  params: { id: number; expectedVersion: number; input: JockeyRawInput },
): Promise<Result<AdminJockeyRow, ContentMutationError<AdminJockeyRow>>> {
  const preAuth = await requireAdminFor(db, actor, 'updateJockeyAction');
  if (!preAuth.ok) return preAuth;
  if (!isPgId(params.id)) return { ok: false, error: 'NOT_FOUND' };
  try {
    const updated = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const auth = await lockAndVerifyActor(tdb, actor, 'admin');
      if (!auth.ok) throw new ContentRollbackError<AdminJockeyRow>(auth.error);
      const locked = await queryRows<{ id: number }>(tdb, sql`SELECT id FROM jockeys WHERE id = ${params.id} FOR UPDATE`);
      if (locked.length === 0) throw new ContentRollbackError<AdminJockeyRow>('NOT_FOUND');
      const [curRow] = await tdb.select().from(jockeys).where(eq(jockeys.id, params.id));
      const current = mapJockeyRow(curRow!);
      if (current.version !== params.expectedVersion) {
        throw new ContentRollbackError<AdminJockeyRow>({ code: 'STALE', current });
      }
      const parsed = jockeyRowSchema.safeParse({ ...params.input, slug: current.slug });
      if (!parsed.success) {
        throw new ContentRollbackError<AdminJockeyRow>({ code: 'INVALID', fields: zodIssuesToFieldMap(parsed.error) });
      }
      const r = normalizeJockey(parsed.data);
      const diff = computeChangedFields(toJockeyComparable(current), toJockeyComparable(r));
      if (Object.keys(diff.after).length === 0) return current;
      const [saved] = await tdb
        .update(jockeys)
        .set({
          name: r.name, nameJa: r.name_ja, country: r.country,
          noteEn: r.note_en, noteJa: r.note_ja, noteVi: r.note_vi,
          sourceUrl: r.source_url, version: current.version + 1, editedByAdminAt: sql`clock_timestamp()`,
        })
        .where(eq(jockeys.id, current.id))
        .returning();
      await recordAudit(tdb, {
        actorId: auth.value.id,
        action: 'jockey.update',
        entity: 'jockey',
        entityId: String(current.id),
        before: diff.before,
        after: diff.after,
      });
      return mapJockeyRow(saved!);
    });
    return { ok: true, value: updated };
  } catch (err) {
    if (err instanceof ContentRollbackError) return { ok: false, error: err.payload };
    throw err;
  }
}
