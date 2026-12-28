import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceSeries } from '@/db/schema';
import { chunks } from './batch';
import type { ExistingSeries } from './season-read';
import type { LoadedSeasonFile } from './types';

export interface SeasonSeriesInput {
  slug: string;
  nameEn: string;
  nameJa: string | null;
}

export interface CanonicalSeries extends SeasonSeriesInput {
  season: number;
}

export function buildCanonicalSeriesMap(
  seasonFiles: readonly LoadedSeasonFile[],
): Map<string, CanonicalSeries> {
  const canonical = new Map<string, CanonicalSeries>();
  for (const sf of seasonFiles) {
    for (const { data: r } of sf.rows) {
      const prev = canonical.get(r.slug);
      if (!prev || sf.season >= prev.season) {
        canonical.set(r.slug, {
          slug: r.slug,
          nameEn: r.name_en,
          nameJa: r.name_ja,
          season: sf.season,
        });
      }
    }
  }
  return canonical;
}

export function selectSeriesToUpsert(
  canonicalSeries: ReadonlyMap<string, CanonicalSeries>,
  existingSeries: ReadonlyMap<string, ExistingSeries>,
): SeasonSeriesInput[] {
  return [...canonicalSeries.values()]
    .filter((s) => {
      const cur = existingSeries.get(s.slug);
      return !cur || cur.nameEn !== s.nameEn || cur.nameJa !== s.nameJa;
    })
    .map(({ slug, nameEn, nameJa }) => ({ slug, nameEn, nameJa }));
}

export async function upsertRaceSeries(
  tx: Db,
  seriesToUpsert: readonly SeasonSeriesInput[],
  existingSeries: ReadonlyMap<string, ExistingSeries>,
): Promise<Map<string, number>> {
  const seriesIdBySlug = new Map<string, number>();
  for (const [slug, series] of existingSeries) {
    seriesIdBySlug.set(slug, series.id);
  }

  for (const batch of chunks(seriesToUpsert)) {
    const returned = await tx
      .insert(raceSeries)
      .values(batch)
      .onConflictDoUpdate({
        target: raceSeries.slug,
        set: { nameEn: sql`excluded.name_en`, nameJa: sql`excluded.name_ja` },
      })
      .returning({ id: raceSeries.id, slug: raceSeries.slug });
    for (const row of returned) {
      seriesIdBySlug.set(row.slug, row.id);
    }
  }

  return seriesIdBySlug;
}
