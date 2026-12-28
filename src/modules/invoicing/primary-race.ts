import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import type { LocalizedText } from './snapshot';

export interface PrimaryRaceName {
  nameEn: string;
  nameJa: string | null;
}

const GRADE_RANK_SQL = sql`CASE r.grade WHEN 'G1' THEN 1 WHEN 'G2' THEN 2 WHEN 'G3' THEN 3 WHEN 'L' THEN 4 ELSE 5 END`;

export function toLocalizedRaceName(
  primary: PrimaryRaceName | undefined,
  fallback: LocalizedText,
): LocalizedText {
  if (!primary) return fallback;
  return {
    en: primary.nameEn,
    ja: primary.nameJa ?? primary.nameEn,
    vi: primary.nameEn,
  };
}

export async function loadPrimaryRaceNames(
  db: Db,
  raceDayIds: readonly number[],
): Promise<Map<number, PrimaryRaceName>> {
  const uniqueIds = [...new Set(raceDayIds)];
  const result = new Map<number, PrimaryRaceName>();
  if (uniqueIds.length === 0) return result;
  const idList = sql.join(uniqueIds.map((id) => sql`${id}::int`), sql`, `);
  const rows = await queryRows<{ race_day_id: number; name_en: string; name_ja: string | null }>(
    db,
    sql`
      SELECT DISTINCT ON (r.race_day_id) r.race_day_id, rs.name_en, rs.name_ja
      FROM races r
      JOIN race_series rs ON rs.id = r.series_id
      WHERE r.race_day_id IN (${idList})
      ORDER BY r.race_day_id, ${GRADE_RANK_SQL}, r.id ASC
    `,
  );
  for (const row of rows) {
    result.set(Number(row.race_day_id), { nameEn: row.name_en, nameJa: row.name_ja });
  }
  return result;
}

export async function loadPrimaryRaceName(
  db: Db,
  raceDayId: number,
  fallback: LocalizedText,
): Promise<LocalizedText> {
  const byDay = await loadPrimaryRaceNames(db, [raceDayId]);
  return toLocalizedRaceName(byDay.get(raceDayId), fallback);
}
