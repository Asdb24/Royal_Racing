import { eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceSeries } from '@/db/schema';
import type { ParsedCsvRow } from './csv';
import type { ImporterIssue } from './errors';
import {
  RACE_SERIES_DATE_RULES,
  raceSeriesRowSchema,
  type RaceSeriesDateRule,
  type RaceSeriesRow,
} from './race-series-schema';

export { RACE_SERIES_DATE_RULES, raceSeriesRowSchema, type RaceSeriesDateRule, type RaceSeriesRow };

export interface ExistingSeriesMetaRecord {
  id: number;
  slug: string;
  featuredRank: number | null;
  dateRule: RaceSeriesDateRule | null;
  anchorSeriesId: number | null;
  anchorSlug: string | null;
  sourceUrl: string | null;
}

export interface ExistingRaceSeriesMeta {
  bySlug: Map<string, ExistingSeriesMetaRecord>;
  slugById: Map<number, string>;
}

export interface RaceSeriesPlan {
  added: number;
  changed: number;
  missing: string[];
  toUpdate: RaceSeriesRow[];
  rankResetSlugs: string[];
  toClearSlugs: string[];
}

function hasAnyMeta(rec: ExistingSeriesMetaRecord): boolean {
  return (
    rec.featuredRank !== null ||
    rec.dateRule !== null ||
    rec.anchorSeriesId !== null ||
    rec.sourceUrl !== null
  );
}

export async function readRaceSeriesMeta(db: Db): Promise<ExistingRaceSeriesMeta> {
  const rows = await db
    .select({
      id: raceSeries.id,
      slug: raceSeries.slug,
      featuredRank: raceSeries.featuredRank,
      dateRule: raceSeries.dateRule,
      anchorSeriesId: raceSeries.anchorSeriesId,
      sourceUrl: raceSeries.sourceUrl,
    })
    .from(raceSeries);

  const slugById = new Map<number, string>();
  for (const row of rows) slugById.set(row.id, row.slug);

  const bySlug = new Map<string, ExistingSeriesMetaRecord>();
  for (const row of rows) {
    bySlug.set(row.slug, {
      id: row.id,
      slug: row.slug,
      featuredRank: row.featuredRank,
      dateRule: row.dateRule,
      anchorSeriesId: row.anchorSeriesId,
      anchorSlug: row.anchorSeriesId === null ? null : (slugById.get(row.anchorSeriesId) ?? null),
      sourceUrl: row.sourceUrl,
    });
  }
  return { bySlug, slugById };
}

function detectAnchorCycleErrors(anchorBySlug: ReadonlyMap<string, string>): ImporterIssue[] {
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];
  const issues: ImporterIssue[] = [];
  const reported = new Set<string>();

  function visit(node: string): void {
    const st = state.get(node);
    if (st === 'done') return;
    if (st === 'visiting') {
      const cycle = [...stack.slice(stack.indexOf(node)), node].join(' -> ');
      if (!reported.has(cycle)) {
        reported.add(cycle);
        issues.push({ code: 'ANCHOR_CYCLE', file: 'race-series.csv', cycle });
      }
      return;
    }
    state.set(node, 'visiting');
    stack.push(node);
    const next = anchorBySlug.get(node);
    if (next !== undefined) visit(next);
    stack.pop();
    state.set(node, 'done');
  }

  for (const slug of [...anchorBySlug.keys()].sort()) visit(slug);
  return issues;
}

export function validateRaceSeriesRefs(
  rows: readonly ParsedCsvRow<RaceSeriesRow>[],
  availableSeriesSlugs: ReadonlySet<string>,
  existingMeta: ExistingRaceSeriesMeta,
  retireMissing: boolean,
): ImporterIssue[] {
  const issues: ImporterIssue[] = [];
  const seenRanks = new Map<number, number>();
  const incomingSlugs = new Set<string>();

  for (const entry of rows) {
    const r = entry.data;
    incomingSlugs.add(r.slug);
    if (!availableSeriesSlugs.has(r.slug)) {
      issues.push({ code: 'RACE_SERIES_NOT_FOUND', file: 'race-series.csv', line: entry.line, slug: r.slug });
    }
    if (r.anchor_slug !== null && !availableSeriesSlugs.has(r.anchor_slug)) {
      issues.push({ code: 'ANCHOR_SERIES_NOT_FOUND', file: 'race-series.csv', line: entry.line, anchorSlug: r.anchor_slug });
    }
    if (r.featured_rank !== null) {
      const prevLine = seenRanks.get(r.featured_rank);
      if (prevLine !== undefined) {
        issues.push({ code: 'DUPLICATE_FEATURED_RANK', file: 'race-series.csv', line: entry.line, rank: r.featured_rank, firstLine: prevLine });
      } else {
        seenRanks.set(r.featured_rank, entry.line);
      }
    }
  }

  const effectiveAnchors = new Map<string, string>();
  for (const [slug, cur] of existingMeta.bySlug) {
    if (incomingSlugs.has(slug)) continue;
    if (!retireMissing && cur.featuredRank !== null && seenRanks.has(cur.featuredRank)) {
      issues.push({ code: 'FEATURED_RANK_TAKEN', file: 'race-series.csv', line: seenRanks.get(cur.featuredRank)!, rank: cur.featuredRank, existingSlug: slug });
    }
    if (!retireMissing && cur.anchorSlug !== null) {
      effectiveAnchors.set(slug, cur.anchorSlug);
    }
  }
  for (const entry of rows) {
    if (entry.data.anchor_slug !== null) effectiveAnchors.set(entry.data.slug, entry.data.anchor_slug);
  }
  if (retireMissing) {
    const activeAnchorTargets = new Set(effectiveAnchors.values());
    for (const [slug, cur] of existingMeta.bySlug) {
      if (hasAnyMeta(cur) && !incomingSlugs.has(slug) && activeAnchorTargets.has(slug)) {
        issues.push({ code: 'ANCHOR_TARGET_RETIRED', file: 'race-series.csv', slug });
      }
    }
  }
  issues.push(...detectAnchorCycleErrors(effectiveAnchors));
  return issues;
}

export function planRaceSeriesMeta(
  existingMeta: ExistingRaceSeriesMeta,
  rows: readonly ParsedCsvRow<RaceSeriesRow>[],
): RaceSeriesPlan {
  const incomingSlugs = new Set<string>();
  const toUpdate: RaceSeriesRow[] = [];
  const rankResetSlugs: string[] = [];
  let added = 0;
  let changed = 0;

  for (const { data: r } of rows) {
    incomingSlugs.add(r.slug);
    const cur = existingMeta.bySlug.get(r.slug);
    if (!cur || !hasAnyMeta(cur)) {
      added++;
      toUpdate.push(r);
      continue;
    }
    const diff =
      cur.featuredRank !== r.featured_rank ||
      cur.dateRule !== r.date_rule ||
      cur.anchorSlug !== r.anchor_slug ||
      cur.sourceUrl !== r.source_url;
    if (diff) {
      changed++;
      toUpdate.push(r);
      if (cur.featuredRank !== r.featured_rank && cur.featuredRank !== null) {
        rankResetSlugs.push(r.slug);
      }
    }
  }

  const missing: string[] = [];
  for (const [slug, cur] of existingMeta.bySlug) {
    if (hasAnyMeta(cur) && !incomingSlugs.has(slug)) missing.push(slug);
  }
  missing.sort();
  return { added, changed, missing, toUpdate, rankResetSlugs, toClearSlugs: missing };
}

export async function writeRaceSeriesMeta(
  tx: Db,
  plan: RaceSeriesPlan,
  clearMissing: boolean,
): Promise<void> {
  if (plan.toUpdate.length === 0 && (!clearMissing || plan.toClearSlugs.length === 0)) return;
  const allSeries = await tx.select({ id: raceSeries.id, slug: raceSeries.slug }).from(raceSeries);
  const idBySlug = new Map(allSeries.map((s) => [s.slug, s.id]));

  if (clearMissing && plan.toClearSlugs.length > 0) {
    const clearIds = plan.toClearSlugs.map((s) => idBySlug.get(s)).filter((id): id is number => id !== undefined);
    if (clearIds.length > 0) {
      await tx.update(raceSeries).set({ featuredRank: null, dateRule: null, anchorSeriesId: null, sourceUrl: null }).where(inArray(raceSeries.id, clearIds));
    }
  }

  const resetIds = plan.rankResetSlugs.map((s) => idBySlug.get(s)).filter((id): id is number => id !== undefined);
  if (resetIds.length > 0) {
    await tx.update(raceSeries).set({ featuredRank: null }).where(inArray(raceSeries.id, resetIds));
  }

  for (const r of plan.toUpdate) {
    const id = idBySlug.get(r.slug)!;
    const anchorSeriesId = r.anchor_slug === null ? null : idBySlug.get(r.anchor_slug)!;
    await tx.update(raceSeries).set({ featuredRank: r.featured_rank, dateRule: r.date_rule, anchorSeriesId, sourceUrl: r.source_url }).where(eq(raceSeries.id, id));
  }
}
