import { eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { raceDays, races, raceSeries, venues } from '@/db/schema';
import { chunks } from './batch';
import { findReferencingSourcesById } from './fk-refs';
import type { PlannedImport } from './orchestrate-write';
import { isRaceDayLocked } from './race-day-lock';
import { findReferencedRaceDayIds } from './race-day-refs';
import { findOverRetiringRaceDays } from './retire-race-days';
import { buildRaceBlock, findDayExternalRefs, type FkContext, type MainRaceMeta } from './retire-safety';
import type { RetireRaceItem } from './retire-targets';
import type { RetireBlock } from './types';

export function notInIds(column: string, ids: readonly number[]): SQL | undefined {
  if (ids.length === 0) return undefined;
  return sql`NOT (${sql.raw(column)} = ANY(${sql.param([...ids])}::int[]))`;
}

export function notInPairs(colA: string, colB: string, pairs: readonly (readonly [number, number])[]): SQL | undefined {
  if (pairs.length === 0) return undefined;
  const a = sql.param(pairs.map(([x]) => x));
  const b = sql.param(pairs.map(([, y]) => y));
  return sql`NOT EXISTS (SELECT 1 FROM unnest(${a}::int[], ${b}::int[]) AS _x(a, b) WHERE ${sql.raw(colA)} = _x.a AND ${sql.raw(colB)} = _x.b)`;
}

function computeRaceDayDeltas(planned: PlannedImport) {
  const addedInByDay = new Map<number, number>();
  const movedOutByDay = new Map<number, number>();
  const addedBySeries = new Set<string>();
  const existing = planned.existingSeasons;
  if (!planned.seasonPlan || !existing) return { addedInByDay, movedOutByDay, addedBySeries };

  for (const m of planned.seasonPlan.movedRaceDays) {
    movedOutByDay.set(m.raceDayId, (movedOutByDay.get(m.raceDayId) ?? 0) + 1);
  }
  for (const fp of planned.seasonPlan.filePlans) {
    for (const entry of fp.racesToUpsert) {
      const r = entry.data;
      const cur = existing.raceByKey.get(`${r.slug}|${fp.season}`);
      const destDayId = existing.dayIdByKey.get(`${r.venue_slug}|${r.on_date}`);
      if (!cur) addedBySeries.add(r.slug);
      if (destDayId !== undefined && (!cur || cur.raceDayId !== destDayId)) {
        addedInByDay.set(destDayId, (addedInByDay.get(destDayId) ?? 0) + 1);
      }
    }
  }
  return { addedInByDay, movedOutByDay, addedBySeries };
}

async function loadRaceCountsByDay(tx: Db, dayIds: readonly number[]): Promise<Map<number, number>> {
  const totalByDay = new Map<number, number>();
  for (const batch of chunks([...new Set(dayIds)])) {
    const idList = sql.join(batch.map((id) => sql`${id}::int`), sql`, `);
    const res = await tx.execute(sql`
      SELECT race_day_id::int AS day_id, count(*)::int AS cnt
      FROM races WHERE race_day_id IN (${idList})
      GROUP BY race_day_id
    `);
    for (const row of (res as unknown as { rows: Array<{ day_id: number; cnt: number }> }).rows) {
      totalByDay.set(row.day_id, row.cnt);
    }
  }
  return totalByDay;
}

async function findEmptySeriesIds(
  tx: Db,
  deletedRaces: readonly RetireRaceItem[],
  addedBySeries: ReadonlySet<string>,
) {
  const candidateSeriesIds = [...new Set(deletedRaces.map((r) => r.seriesId))];
  const deletedRaceIds = new Set(deletedRaces.map((r) => r.id));
  const occupied = new Set<number>();
  for (const batch of chunks(candidateSeriesIds)) {
    const rows = await tx.select({ id: races.id, seriesId: races.seriesId }).from(races).where(inArray(races.seriesId, batch));
    for (const r of rows) if (!deletedRaceIds.has(r.id)) occupied.add(r.seriesId);
  }
  const metaRows = await tx
    .select({ id: raceSeries.id, slug: raceSeries.slug, featuredRank: raceSeries.featuredRank, dateRule: raceSeries.dateRule })
    .from(raceSeries)
    .where(inArray(raceSeries.id, candidateSeriesIds));
  const metaById = new Map(metaRows.map((m) => [m.id, m]));
  const emptySeriesIds = candidateSeriesIds.filter((id) => {
    const meta = metaById.get(id);
    return !occupied.has(id) && !(meta && addedBySeries.has(meta.slug));
  });
  return { metaById, emptySeriesIds };
}

async function previewEmptyRaceSeries(
  tx: Db,
  fk: FkContext,
  planned: PlannedImport,
  deletedRaces: readonly RetireRaceItem[],
  addedBySeries: ReadonlySet<string>,
  blocked: RetireBlock[],
): Promise<void> {
  if (deletedRaces.length === 0) return;
  const { metaById, emptySeriesIds } = await findEmptySeriesIds(tx, deletedRaces, addedBySeries);
  if (emptySeriesIds.length === 0) return;

  const clearedSlugs = new Set(planned.raceSeriesPlan?.toClearSlugs ?? []);
  const updatedBySlug = new Map((planned.raceSeriesPlan?.toUpdate ?? []).map((u) => [u.slug, u]));
  const incomingAnchorSlugs = new Set(
    (planned.raceSeriesPlan?.toUpdate ?? [])
      .map((u) => u.anchor_slug)
      .filter((s): s is string => s !== null),
  );
  const anchorChangedIds = new Set<number>();
  if (planned.existingSeriesMeta) {
    for (const [slug, rec] of planned.existingSeriesMeta.bySlug) {
      const upd = updatedBySlug.get(slug);
      if (clearedSlugs.has(slug) || (upd && upd.anchor_slug !== rec.anchorSlug)) anchorChangedIds.add(rec.id);
    }
  }
  const excludeWhere = new Map<string, SQL>();
  const anchorPred = notInIds('s.id', [...anchorChangedIds]);
  if (anchorPred) excludeWhere.set('race_series', anchorPred);
  const seriesRefs = await findReferencingSourcesById(tx, fk.edges, fk.currentSchema, 'race_series', emptySeriesIds, new Set(['races']), excludeWhere);

  for (const seriesId of emptySeriesIds) {
    const meta = metaById.get(seriesId);
    const refSet = new Set(seriesRefs.get(seriesId) ?? []);
    if (meta && incomingAnchorSlugs.has(meta.slug)) refSet.add('race_series(anchor_series_id)');
    const refs = refSet.size > 0 ? [...refSet].sort() : undefined;
    const upd = meta ? updatedBySlug.get(meta.slug) : undefined;
    const isCleared = meta ? clearedSlugs.has(meta.slug) : false;
    const featuredRank = upd ? upd.featured_rank : isCleared ? null : meta?.featuredRank ?? null;
    const dateRule = upd ? upd.date_rule : isCleared ? null : meta?.dateRule ?? null;
    const reason = refs ?? (featuredRank !== null || dateRule !== null ? ['race-series.csv'] : null);
    if (!reason) continue;
    for (const item of deletedRaces.filter((r) => r.seriesId === seriesId)) {
      blocked.push({ code: 'RETIRE_REFERENCED', file: item.file, key: item.key, table: 'race_series', referencedBy: reason });
    }
  }
}

export interface EmptiedRaceDays {
  /** Nothing refers to them, so the write removes them. */
  deletedRaceDayIds: number[];
  /** Every day left without races: the write removes it, or cancels it when an order refers to it. */
  emptiedRaceDayIds: number[];
}

const NO_EMPTIED_DAYS: EmptiedRaceDays = { deletedRaceDayIds: [], emptiedRaceDayIds: [] };

async function findEmptiedRaceDays(
  tx: Db,
  planned: PlannedImport,
  candidateDayIds: readonly number[],
  totalByDay: ReadonlyMap<number, number>,
  deltas: { addedInByDay: ReadonlyMap<number, number>; movedOutByDay: ReadonlyMap<number, number> },
  unblockedRaces: readonly RetireRaceItem[],
  nowIso: string,
): Promise<EmptiedRaceDays> {
  const retiredByDay = new Map<number, number>();
  for (const r of unblockedRaces) retiredByDay.set(r.raceDayId, (retiredByDay.get(r.raceDayId) ?? 0) + 1);
  const emptyCandidates = [...new Set(candidateDayIds)].filter((id) => {
    const remaining = (totalByDay.get(id) ?? 0) + (deltas.addedInByDay.get(id) ?? 0) - (deltas.movedOutByDay.get(id) ?? 0) - (retiredByDay.get(id) ?? 0);
    return remaining <= 0;
  });
  if (emptyCandidates.length === 0) return NO_EMPTIED_DAYS;
  const rows = await tx
    .select({ id: raceDays.id, venueSlug: venues.slug, onDate: raceDays.onDate, status: raceDays.status, timezone: venues.timezone })
    .from(raceDays)
    .innerJoin(venues, eq(raceDays.venueId, venues.id))
    .where(inArray(raceDays.id, emptyCandidates));
  const unlockedEmpty = rows
    .filter((d) => !isRaceDayLocked({
      onDate: d.onDate,
      status: d.status,
      oldTimezone: d.timezone,
      newTimezone: planned.timezoneBySlug.get(d.venueSlug) ?? d.timezone,
      nowIso,
    }))
    .map((d) => d.id);
  if (unlockedEmpty.length === 0) return NO_EMPTIED_DAYS;
  const referenced = await findReferencedRaceDayIds(tx, unlockedEmpty);
  return { deletedRaceDayIds: unlockedEmpty.filter((id) => !referenced.has(id)), emptiedRaceDayIds: unlockedEmpty };
}

export async function previewRaces(
  tx: Db,
  fk: FkContext,
  planned: PlannedImport,
  items: readonly RetireRaceItem[],
  mainRaceByDay: ReadonlyMap<number, MainRaceMeta>,
  nowIso: string,
  blocked: RetireBlock[],
): Promise<EmptiedRaceDays> {
  const deltas = computeRaceDayDeltas(planned);
  const movedOldDayIds = [...(planned.seasonPlan?.oldRaceDayIdsToCheck ?? [])];
  const candidateDayIds = [...new Set([...items.map((i) => i.raceDayId), ...movedOldDayIds])];
  const totalByDay = await loadRaceCountsByDay(tx, candidateDayIds);
  if (items.length === 0) {
    return findEmptiedRaceDays(tx, planned, movedOldDayIds, totalByDay, deltas, [], nowIso);
  }

  const overSlugByDay = await findOverRetiringRaceDays(
    tx, items.map((i) => i.raceDayId),
    { nowIso, oldTimezoneBySlug: planned.existingVenues?.timezoneBySlug, newTimezoneBySlug: planned.timezoneBySlug },
    false,
  );
  const raceRefs = await findReferencingSourcesById(tx, fk.edges, fk.currentSchema, 'races', items.map((i) => i.id));
  const retireCountByDay = new Map<number, number>();
  for (const i of items) retireCountByDay.set(i.raceDayId, (retireCountByDay.get(i.raceDayId) ?? 0) + 1);
  const emptyDayIds = new Set(
    [...retireCountByDay.entries()]
      .filter(([id, cnt]) => (totalByDay.get(id) ?? 0) + (deltas.addedInByDay.get(id) ?? 0) - (deltas.movedOutByDay.get(id) ?? 0) <= cnt)
      .map(([id]) => id),
  );
  const guardedDayIds = [...new Set(
    items.filter((i) => emptyDayIds.has(i.raceDayId) || mainRaceByDay.get(i.raceDayId)?.mainRaceId === i.id).map((i) => i.raceDayId),
  )];
  const dayRefs = await findDayExternalRefs(tx, fk, guardedDayIds);

  const unblocked: RetireRaceItem[] = [];
  for (const item of items) {
    const overSlug = overSlugByDay.get(item.raceDayId);
    if (overSlug !== undefined) {
      blocked.push({ code: 'RETIRE_RACE_DAY_OVER', file: item.file, key: item.key, table: 'races', referencedBy: [], raceDaySlug: overSlug });
      continue;
    }
    const mainMeta = mainRaceByDay.get(item.raceDayId);
    const guardDay = emptyDayIds.has(item.raceDayId) || mainMeta?.mainRaceId === item.id;
    const block = buildRaceBlock(item, raceRefs.get(item.id) ?? [], guardDay ? dayRefs.get(item.raceDayId) : undefined, mainMeta);
    if (block) blocked.push(block);
    else unblocked.push(item);
  }
  const emptied = await findEmptiedRaceDays(tx, planned, candidateDayIds, totalByDay, deltas, unblocked, nowIso);
  await previewEmptyRaceSeries(tx, fk, planned, unblocked, deltas.addedBySeries, blocked);
  return emptied;
}
