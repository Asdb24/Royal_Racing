import { eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { horseTitles, horses } from '@/db/schema';
import { chunks } from './batch';
import type { ParsedCsvRow } from './csv';
import type { ImporterIssue } from './errors';
import type { HorseRow, HorseTitleRow } from './rows';

export type HorseRecord = typeof horses.$inferSelect;

export interface ExistingHorses {
  bySlug: Map<string, HorseRecord>;
  idBySlug: Map<string, number>;
}

export interface HorsePlan {
  added: number;
  changed: number;
  missing: string[];
  toWrite: ParsedCsvRow<HorseRow>[];
  adminConflicts: Array<{ key: string; line: number }>;
}

export interface ExistingHorseTitle {
  id: number;
  horseSlug: string;
  titleEn: string;
  titleJa: string;
  titleVi: string;
  year: number;
}

export interface HorseTitlePlan {
  added: number;
  changed: number;
  missing: string[];
  toWrite: ParsedCsvRow<HorseTitleRow>[];
}

function isHorseChanged(cur: HorseRecord, r: HorseRow): boolean {
  return (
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
  );
}

export async function readHorses(db: Db): Promise<ExistingHorses> {
  const rows = await db.select().from(horses);
  const bySlug = new Map<string, HorseRecord>();
  const idBySlug = new Map<string, number>();
  for (const row of rows) {
    bySlug.set(row.slug, row);
    idBySlug.set(row.slug, row.id);
  }
  return { bySlug, idBySlug };
}

export function planHorses(
  existing: ExistingHorses,
  incoming: readonly ParsedCsvRow<HorseRow>[],
  opts?: { overwriteAdminEdits?: boolean },
): HorsePlan {
  const incomingSlugs = new Set(incoming.map((r) => r.data.slug));
  const missing = [...existing.bySlug.keys()].filter((s) => !incomingSlugs.has(s)).sort();
  const toWrite: ParsedCsvRow<HorseRow>[] = [];
  const adminConflicts: Array<{ key: string; line: number }> = [];
  let added = 0;
  let changed = 0;

  for (const entry of incoming) {
    const cur = existing.bySlug.get(entry.data.slug);
    if (!cur) {
      added++;
      toWrite.push(entry);
    } else if (isHorseChanged(cur, entry.data)) {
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

const HORSE_UPDATE_SET = {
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
  version: sql`${horses.version} + 1`,
  editedByAdminAt: sql`NULL`,
};

function toHorseValues(r: HorseRow) {
  return {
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
  };
}

export async function writeHorses(
  tx: Db,
  plan: HorsePlan | null,
  existing: ExistingHorses,
): Promise<Map<string, number>> {
  const horseIdBySlug = new Map(existing.idBySlug);
  if (!plan || plan.toWrite.length === 0) {
    return horseIdBySlug;
  }

  for (const batch of chunks(plan.toWrite)) {
    const returned = await tx
      .insert(horses)
      .values(batch.map(({ data: r }) => toHorseValues(r)))
      .onConflictDoUpdate({
        target: horses.slug,
        set: HORSE_UPDATE_SET,
      })
      .returning({ id: horses.id, slug: horses.slug });

    for (const row of returned) {
      horseIdBySlug.set(row.slug, row.id);
    }
  }

  return horseIdBySlug;
}

export async function readHorseTitles(db: Db): Promise<Map<string, ExistingHorseTitle>> {
  const rows = await db
    .select({
      id: horseTitles.id,
      horseSlug: horses.slug,
      titleEn: horseTitles.titleEn,
      titleJa: horseTitles.titleJa,
      titleVi: horseTitles.titleVi,
      year: horseTitles.year,
    })
    .from(horseTitles)
    .innerJoin(horses, eq(horseTitles.horseId, horses.id));

  const byKey = new Map<string, ExistingHorseTitle>();
  for (const row of rows) {
    byKey.set(`${row.horseSlug}|${row.titleEn}|${row.year}`, row);
  }
  return byKey;
}

export function validateHorseTitleRefs(
  incoming: readonly ParsedCsvRow<HorseTitleRow>[],
  availableHorseSlugs: ReadonlySet<string>,
): ImporterIssue[] {
  const issues: ImporterIssue[] = [];
  for (const row of incoming) {
    if (!availableHorseSlugs.has(row.data.horse_slug)) {
      issues.push({ code: 'HORSE_NOT_FOUND', file: 'horse-titles.csv', line: row.line, horseSlug: row.data.horse_slug });
    }
  }
  return issues;
}

export function planHorseTitles(
  existing: ReadonlyMap<string, ExistingHorseTitle>,
  incoming: readonly ParsedCsvRow<HorseTitleRow>[],
): HorseTitlePlan {
  const incomingKeys = new Set(
    incoming.map((r) => `${r.data.horse_slug}|${r.data.title_en}|${r.data.year}`),
  );
  const missing = [...existing.keys()].filter((k) => !incomingKeys.has(k)).sort();
  const toWrite: ParsedCsvRow<HorseTitleRow>[] = [];
  let added = 0;
  let changed = 0;

  for (const entry of incoming) {
    const key = `${entry.data.horse_slug}|${entry.data.title_en}|${entry.data.year}`;
    const cur = existing.get(key);
    if (!cur) {
      added++;
      toWrite.push(entry);
    } else if (cur.titleJa !== entry.data.title_ja || cur.titleVi !== entry.data.title_vi) {
      changed++;
      toWrite.push(entry);
    }
  }

  return { added, changed, missing, toWrite };
}

export async function writeHorseTitles(
  tx: Db,
  plan: HorseTitlePlan,
  horseIdBySlug: ReadonlyMap<string, number>,
): Promise<void> {
  if (plan.toWrite.length === 0) return;

  for (const batch of chunks(plan.toWrite)) {
    await tx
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
      });
  }
}
