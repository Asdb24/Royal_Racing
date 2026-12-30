import { eq } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { horseJockeys, horses, jockeys } from '@/db/schema';
import { chunks } from './batch';
import type { ParsedCsvRow } from './csv';
import type { ImporterIssue } from './errors';
import type { HorseJockeyRow } from './rows';

export interface HorseJockeyPlan {
  added: number;
  changed: number;
  missing: string[];
  toAdd: ParsedCsvRow<HorseJockeyRow>[];
}

export async function readHorseJockeys(db: Db): Promise<Set<string>> {
  const rows = await db
    .select({ horseSlug: horses.slug, jockeySlug: jockeys.slug })
    .from(horseJockeys)
    .innerJoin(horses, eq(horseJockeys.horseId, horses.id))
    .innerJoin(jockeys, eq(horseJockeys.jockeyId, jockeys.id));
  return new Set(rows.map((l) => `${l.horseSlug}|${l.jockeySlug}`));
}

export function validateHorseJockeyRefs(
  incoming: readonly ParsedCsvRow<HorseJockeyRow>[],
  availableHorseSlugs: ReadonlySet<string>,
  availableJockeySlugs: ReadonlySet<string>,
): ImporterIssue[] {
  const issues: ImporterIssue[] = [];
  for (const row of incoming) {
    if (!availableHorseSlugs.has(row.data.horse_slug)) {
      issues.push({ code: 'HORSE_NOT_FOUND', file: 'horse-jockeys.csv', line: row.line, horseSlug: row.data.horse_slug });
    }
    if (!availableJockeySlugs.has(row.data.jockey_slug)) {
      issues.push({ code: 'JOCKEY_NOT_FOUND', file: 'horse-jockeys.csv', line: row.line, jockeySlug: row.data.jockey_slug });
    }
  }
  return issues;
}

export function planHorseJockeys(
  existingKeys: ReadonlySet<string>,
  incoming: readonly ParsedCsvRow<HorseJockeyRow>[],
): HorseJockeyPlan {
  const incomingKeys = new Set(incoming.map((r) => `${r.data.horse_slug}|${r.data.jockey_slug}`));
  const missing = [...existingKeys].filter((k) => !incomingKeys.has(k)).sort();
  const toAdd = incoming.filter(
    (entry) => !existingKeys.has(`${entry.data.horse_slug}|${entry.data.jockey_slug}`),
  );
  return { added: toAdd.length, changed: 0, missing, toAdd };
}

export async function writeHorseJockeys(
  tx: Db,
  plan: HorseJockeyPlan,
  horseIdBySlug: ReadonlyMap<string, number>,
  jockeyIdBySlug: ReadonlyMap<string, number>,
): Promise<void> {
  if (plan.toAdd.length === 0) return;

  for (const batch of chunks(plan.toAdd)) {
    await tx
      .insert(horseJockeys)
      .values(
        batch.map(({ data: r }) => ({
          horseId: horseIdBySlug.get(r.horse_slug)!,
          jockeyId: jockeyIdBySlug.get(r.jockey_slug)!,
        })),
      )
      .onConflictDoNothing();
  }
}
