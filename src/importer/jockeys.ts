import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { jockeys } from '@/db/schema';
import { chunks } from './batch';
import type { ParsedCsvRow } from './csv';
import type { JockeyRow } from './rows';

export type JockeyRecord = typeof jockeys.$inferSelect;

export interface ExistingJockeys {
  bySlug: Map<string, JockeyRecord>;
  idBySlug: Map<string, number>;
}

export interface JockeyPlan {
  added: number;
  changed: number;
  missing: string[];
  toWrite: ParsedCsvRow<JockeyRow>[];
  adminConflicts: Array<{ key: string; line: number }>;
}

function isJockeyChanged(cur: JockeyRecord, r: JockeyRow): boolean {
  return (
    cur.name !== r.name ||
    cur.nameJa !== r.name_ja ||
    cur.country !== r.country ||
    cur.noteEn !== r.note_en ||
    cur.noteJa !== r.note_ja ||
    cur.noteVi !== r.note_vi ||
    cur.sourceUrl !== r.source_url
  );
}

export async function readJockeys(db: Db): Promise<ExistingJockeys> {
  const rows = await db.select().from(jockeys);
  const bySlug = new Map<string, JockeyRecord>();
  const idBySlug = new Map<string, number>();
  for (const row of rows) {
    bySlug.set(row.slug, row);
    idBySlug.set(row.slug, row.id);
  }
  return { bySlug, idBySlug };
}

export function planJockeys(
  existing: ExistingJockeys,
  incoming: readonly ParsedCsvRow<JockeyRow>[],
  opts?: { overwriteAdminEdits?: boolean },
): JockeyPlan {
  const incomingSlugs = new Set(incoming.map((r) => r.data.slug));
  const missing = [...existing.bySlug.keys()].filter((s) => !incomingSlugs.has(s)).sort();
  const toWrite: ParsedCsvRow<JockeyRow>[] = [];
  const adminConflicts: Array<{ key: string; line: number }> = [];
  let added = 0;
  let changed = 0;

  for (const entry of incoming) {
    const cur = existing.bySlug.get(entry.data.slug);
    if (!cur) {
      added++;
      toWrite.push(entry);
    } else if (isJockeyChanged(cur, entry.data)) {
      if (cur.editedByAdminAt !== null && !opts?.overwriteAdminEdits) {
        adminConflicts.push({ key: entry.data.slug, line: entry.line });
        continue;
      }
      changed++;
      toWrite.push(entry);
    }
  }

  return { added, changed, missing, toWrite, adminConflicts };
}

export async function writeJockeys(
  tx: Db,
  plan: JockeyPlan | null,
  existing: ExistingJockeys,
): Promise<Map<string, number>> {
  const jockeyIdBySlug = new Map(existing.idBySlug);
  if (!plan || plan.toWrite.length === 0) {
    return jockeyIdBySlug;
  }

  for (const batch of chunks(plan.toWrite)) {
    const returned = await tx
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
          version: sql`${jockeys.version} + 1`,
          editedByAdminAt: sql`NULL`,
        },
      })
      .returning({ id: jockeys.id, slug: jockeys.slug });

    for (const row of returned) {
      jockeyIdBySlug.set(row.slug, row.id);
    }
  }

  return jockeyIdBySlug;
}
