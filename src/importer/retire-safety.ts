import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { chunks } from './batch';
import {
  findReferencingSourcesById,
  findReferencingSourcesViaChild,
  type ForeignKeyEdge,
} from './fk-refs';
import type { PlannedImport } from './orchestrate-write';
import type { RetireBlock } from './types';
import type { RetireRaceItem } from './retire-targets';

export interface MainRaceMeta {
  mainRaceId: number;
  raceDaySlug: string;
}

export interface FkContext {
  currentSchema: string;
  edges: ForeignKeyEdge[];
}

export function validateMaxRetireOption(
  retireMissing: boolean,
  maxRetire: number | undefined,
): void {
  if (maxRetire === undefined) return;
  if (!retireMissing) {
    throw new Error('Cannot use maxRetire without retireMissing');
  }
  if (!Number.isSafeInteger(maxRetire) || maxRetire < 0) {
    throw new Error('maxRetire must be a non-negative integer');
  }
}

function buildExistingCountByFile(planned: PlannedImport): Map<string, number> {
  const counts = new Map<string, number>();
  if (planned.existingVenues) {
    counts.set('venues.csv', planned.existingVenues.bySlug.size);
  }
  if (planned.seasonPlan && planned.existingSeasons) {
    for (const fp of planned.seasonPlan.filePlans) {
      const n = planned.existingSeasons.races.filter(
        (r) => r.season === fp.season && r.sourceGroup === fp.sourceGroup,
      ).length;
      counts.set(fp.file, n);
    }
  }
  if (planned.existingSeriesMeta) {
    let metaCount = 0;
    for (const rec of planned.existingSeriesMeta.bySlug.values()) {
      if (rec.featuredRank !== null || rec.dateRule !== null || rec.anchorSeriesId !== null || rec.sourceUrl !== null) {
        metaCount += 1;
      }
    }
    counts.set('race-series.csv', metaCount);
  }
  if (planned.existingHorses) counts.set('horses.csv', planned.existingHorses.bySlug.size);
  if (planned.existingHorseTitles) counts.set('horse-titles.csv', planned.existingHorseTitles.size);
  if (planned.existingJockeys) counts.set('jockeys.csv', planned.existingJockeys.bySlug.size);
  counts.set('horse-jockeys.csv', planned.existingHorseJockeyCount);
  if (planned.existingVenueEvents) {
    let jp = 0;
    let us = 0;
    for (const country of planned.existingVenueEvents.countryByKey.values()) {
      if (country === 'JP') jp++;
      else us++;
    }
    counts.set('venue-events.csv', jp);
    counts.set('venue-events-us.csv', us);
  }
  return counts;
}

export function checkRetireThresholds(
  planned: PlannedImport,
  maxRetire?: number,
): RetireBlock[] {
  const existingCounts = buildExistingCountByFile(planned);
  const blocks: RetireBlock[] = [];

  for (const rep of planned.fileReports) {
    const retireCount = rep.missing.length;
    if (retireCount === 0) continue;
    const existingCount = existingCounts.get(rep.file) ?? 0;

    if (maxRetire !== undefined) {
      if (retireCount > maxRetire) {
        blocks.push({
          file: rep.file,
          key: `${retireCount}/${existingCount}`,
          table: rep.file,
          referencedBy: [],
          reason: `${rep.file}: định gỡ ${retireCount}/${existingCount} dòng, vượt quá --max-retire ${maxRetire}`,
        });
      }
      continue;
    }

    if (retireCount > 10 && retireCount * 20 > existingCount) {
      const pct = existingCount > 0 ? ((retireCount / existingCount) * 100).toFixed(1) : '100.0';
      blocks.push({
        file: rep.file,
        key: `${retireCount}/${existingCount}`,
        table: rep.file,
        referencedBy: [],
        reason: `${rep.file}: định gỡ ${retireCount}/${existingCount} dòng (${pct}%), vượt ngưỡng an toàn (quá 10 dòng và quá 5%); dùng --max-retire ${retireCount} nếu cố ý`,
      });
    }
  }

  return blocks;
}

export async function loadMainRaceByDay(
  tx: Db,
  raceDayIds: readonly number[],
): Promise<Map<number, MainRaceMeta>> {
  const result = new Map<number, MainRaceMeta>();
  const uniqueIds = [...new Set(raceDayIds)];
  for (const batch of chunks(uniqueIds)) {
    const idList = sql.join(
      batch.map((id) => sql`${id}::int`),
      sql`, `,
    );
    const res = await tx.execute(sql`
      SELECT DISTINCT ON (r.race_day_id)
        r.race_day_id::int AS race_day_id,
        r.id::int AS main_race_id,
        rd.slug AS race_day_slug
      FROM races r
      JOIN race_series rs ON rs.id = r.series_id
      JOIN race_days rd ON rd.id = r.race_day_id
      WHERE r.race_day_id IN (${idList})
      ORDER BY
        r.race_day_id,
        CASE r.grade WHEN 'G1' THEN 1 WHEN 'G2' THEN 2 WHEN 'G3' THEN 3 WHEN 'L' THEN 4 ELSE 5 END,
        rs.slug ASC,
        r.id ASC
    `);
    const rows = (res as unknown as {
      rows: Array<{ race_day_id: number; main_race_id: number; race_day_slug: string }>;
    }).rows;
    for (const row of rows) {
      result.set(row.race_day_id, {
        mainRaceId: row.main_race_id,
        raceDaySlug: row.race_day_slug,
      });
    }
  }
  return result;
}

function mergeDayRefs(
  target: Map<number, Set<string>>,
  additions: ReadonlyMap<number, string[]>,
): void {
  for (const [id, refs] of additions) {
    const set = target.get(id) ?? new Set<string>();
    for (const r of refs) set.add(r);
    target.set(id, set);
  }
}

export async function findDayExternalRefs(
  tx: Db,
  fk: FkContext,
  dayIds: readonly number[],
): Promise<Map<number, Set<string>>> {
  const refs = new Map<number, Set<string>>();
  if (dayIds.length === 0) return refs;
  mergeDayRefs(
    refs,
    await findReferencingSourcesById(
      tx,
      fk.edges,
      fk.currentSchema,
      'race_days',
      dayIds,
      new Set(['races', 'race_day_stands', 'race_day_add_ons']),
    ),
  );
  mergeDayRefs(
    refs,
    await findReferencingSourcesViaChild(
      tx,
      fk.edges,
      fk.currentSchema,
      'race_day_stands',
      'race_day_id',
      dayIds,
    ),
  );
  mergeDayRefs(
    refs,
    await findReferencingSourcesViaChild(
      tx,
      fk.edges,
      fk.currentSchema,
      'race_day_add_ons',
      'race_day_id',
      dayIds,
    ),
  );
  return refs;
}

export async function findEmptyDayIds(
  tx: Db,
  items: readonly RetireRaceItem[],
): Promise<number[]> {
  const missingCountByDay = new Map<number, number>();
  for (const item of items) {
    missingCountByDay.set(item.raceDayId, (missingCountByDay.get(item.raceDayId) ?? 0) + 1);
  }
  const dayIds = [...missingCountByDay.keys()];
  const totalByDay = new Map<number, number>();
  for (const batch of chunks(dayIds)) {
    const res = await tx.execute(sql`
      SELECT race_day_id::int AS day_id, count(*)::int AS cnt
      FROM races WHERE race_day_id IN (${sql.join(batch.map((id) => sql`${id}::int`), sql`, `)})
      GROUP BY race_day_id
    `);
    for (const row of (res as unknown as { rows: Array<{ day_id: number; cnt: number }> }).rows) {
      totalByDay.set(row.day_id, row.cnt);
    }
  }
  return dayIds.filter((id) => totalByDay.get(id) === missingCountByDay.get(id));
}

export function buildRaceBlock(
  item: RetireRaceItem,
  directRefs: readonly string[],
  dayRefs: ReadonlySet<string> | undefined,
  mainMeta: MainRaceMeta | undefined,
): RetireBlock | null {
  const isMain = mainMeta?.mainRaceId === item.id;
  const hasDayRefs = dayRefs !== undefined && dayRefs.size > 0;
  const combined = new Set<string>([...directRefs, ...(hasDayRefs ? dayRefs : [])]);
  if (combined.size === 0) return null;
  const referencedBy = [...combined].sort();
  if (isMain && hasDayRefs) {
    return {
      file: item.file,
      key: item.key,
      table: 'races',
      referencedBy,
      raceDaySlug: mainMeta.raceDaySlug,
      reason: `${item.file} [${item.key}] là giải chính của ngày ${mainMeta.raceDaySlug} đang được tham chiếu bởi ${referencedBy.join(', ')}`,
    };
  }
  return { file: item.file, key: item.key, table: 'races', referencedBy };
}
