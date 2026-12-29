import { inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import {
  horseJockeys,
  horses,
  horseTitles,
  jockeys,
  races,
  raceSeries,
  seats,
  stands,
  venueEvents,
  venues,
} from '@/db/schema';
import { chunks } from './batch';
import {
  findReferencingSourcesById,
  findReferencingSourcesForPairs,
  findReferencingSourcesViaChild,
  loadIncomingForeignKeys,
} from './fk-refs';
import { reconcileDepartedRaceDays, type ReconcileDayLockOptions } from './race-day-reconcile';
import { lockRetiringRaceDays } from './retire-race-days';
import {
  buildRaceBlock,
  findDayExternalRefs,
  findEmptyDayIds,
  type FkContext,
  type MainRaceMeta,
} from './retire-safety';
import type { RetireItem, RetireRaceItem, RetireTargets } from './retire-targets';
import type { RetireBlock } from './types';

function mergeIdRefs(target: Map<number, Set<string>>, additions: ReadonlyMap<number, string[]>): void {
  for (const [id, refs] of additions) {
    const set = target.get(id) ?? new Set<string>();
    for (const r of refs) set.add(r);
    target.set(id, set);
  }
}

function recordBlockedItems(
  items: readonly RetireItem[],
  refsById: ReadonlyMap<number, Set<string>>,
  table: string,
  blocked: RetireBlock[],
): RetireItem[] {
  const unblocked: RetireItem[] = [];
  for (const item of items) {
    const refs = refsById.get(item.id);
    if (refs && refs.size > 0) {
      blocked.push({ code: 'RETIRE_REFERENCED', file: item.file, key: item.key, table, referencedBy: [...refs].sort() });
    } else {
      unblocked.push(item);
    }
  }
  return unblocked;
}

async function retireHorseJockeys(
  tx: Db,
  fk: FkContext,
  targets: RetireTargets['horseJockeys'],
  blocked: RetireBlock[],
): Promise<void> {
  if (targets.length === 0) return;
  const horseSlugs = [...new Set(targets.map((t) => t.horseSlug))];
  const jockeySlugs = [...new Set(targets.map((t) => t.jockeySlug))];
  const hRows = await tx.select({ id: horses.id, slug: horses.slug }).from(horses).where(inArray(horses.slug, horseSlugs));
  const jRows = await tx.select({ id: jockeys.id, slug: jockeys.slug }).from(jockeys).where(inArray(jockeys.slug, jockeySlugs));
  const hIdBySlug = new Map(hRows.map((r) => [r.slug, r.id]));
  const jIdBySlug = new Map(jRows.map((r) => [r.slug, r.id]));

  const resolved = targets
    .map((t) => ({ item: t, hId: hIdBySlug.get(t.horseSlug), jId: jIdBySlug.get(t.jockeySlug) }))
    .filter((r): r is { item: typeof targets[number]; hId: number; jId: number } =>
      r.hId !== undefined && r.jId !== undefined,
    );
  const refsByPair = await findReferencingSourcesForPairs(
    tx, fk.edges, fk.currentSchema, 'horse_jockeys', 'horse_id', 'jockey_id',
    resolved.map((r) => [r.hId, r.jId] as const),
  );

  const toDelete: Array<[number, number]> = [];
  for (const r of resolved) {
    const refs = refsByPair.get(`${r.hId}|${r.jId}`);
    if (refs && refs.length > 0) {
      blocked.push({ code: 'RETIRE_REFERENCED', file: r.item.file, key: r.item.key, table: 'horse_jockeys', referencedBy: refs });
    } else {
      toDelete.push([r.hId, r.jId]);
    }
  }
  for (const batch of chunks(toDelete)) {
    const pairs = batch.map(([hId, jId]) => sql`(${hId}::int, ${jId}::int)`);
    await tx.delete(horseJockeys).where(sql`(${horseJockeys.horseId}, ${horseJockeys.jockeyId}) IN (${sql.join(pairs, sql`, `)})`);
  }
}

async function retireById(
  tx: Db,
  fk: FkContext,
  tableName: string,
  items: readonly RetireItem[],
  deleteBatch: (ids: number[]) => Promise<void>,
  opts: {
    excludeInternal?: ReadonlySet<string>;
    children?: readonly { table: string; parentCol: string; owned?: ReadonlySet<string> }[];
  },
  blocked: RetireBlock[],
): Promise<void> {
  if (items.length === 0) return;
  const ids = items.map((i) => i.id);
  const refsById = new Map<number, Set<string>>();
  mergeIdRefs(
    refsById,
    await findReferencingSourcesById(tx, fk.edges, fk.currentSchema, tableName, ids, opts.excludeInternal),
  );
  for (const child of opts.children ?? []) {
    mergeIdRefs(
      refsById,
      await findReferencingSourcesViaChild(tx, fk.edges, fk.currentSchema, child.table, child.parentCol, ids, child.owned),
    );
  }
  const unblocked = recordBlockedItems(items, refsById, tableName, blocked);
  for (const batch of chunks(unblocked.map((i) => i.id))) {
    await deleteBatch(batch);
  }
}

async function retireRaces(
  tx: Db,
  fk: FkContext,
  items: readonly RetireRaceItem[],
  mainRaceByDay: ReadonlyMap<number, MainRaceMeta>,
  blocked: RetireBlock[],
  lockOpts?: ReconcileDayLockOptions,
): Promise<void> {
  if (items.length === 0) return;
  const overSlugByDay = await lockRetiringRaceDays(tx, items.map((i) => i.raceDayId), lockOpts);
  const raceRefs = await findReferencingSourcesById(tx, fk.edges, fk.currentSchema, 'races', items.map((i) => i.id));
  const emptyDayIds = new Set(await findEmptyDayIds(tx, items));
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
  for (const batch of chunks(unblocked.map((i) => i.id))) {
    await tx.delete(races).where(inArray(races.id, batch));
  }
  await reconcileDepartedRaceDays(tx, new Set(unblocked.map((i) => i.raceDayId)), lockOpts);
  await cleanupEmptyRaceSeries(tx, fk, [...new Set(unblocked.map((i) => i.seriesId))], unblocked, blocked);
}

async function cleanupEmptyRaceSeries(
  tx: Db,
  fk: FkContext,
  candidateSeriesIds: readonly number[],
  deletedRaces: readonly RetireRaceItem[],
  blocked: RetireBlock[],
): Promise<void> {
  if (candidateSeriesIds.length === 0) return;
  const occupied = new Set<number>();
  for (const batch of chunks(candidateSeriesIds)) {
    const rows = await tx.select({ seriesId: races.seriesId }).from(races).where(inArray(races.seriesId, batch));
    for (const r of rows) occupied.add(r.seriesId);
  }
  const emptySeriesIds = candidateSeriesIds.filter((id) => !occupied.has(id));
  if (emptySeriesIds.length === 0) return;

  const seriesRefs = await findReferencingSourcesById(tx, fk.edges, fk.currentSchema, 'race_series', emptySeriesIds, new Set(['races']));
  const metaRows = await tx
    .select({ id: raceSeries.id, featuredRank: raceSeries.featuredRank, dateRule: raceSeries.dateRule })
    .from(raceSeries)
    .where(inArray(raceSeries.id, emptySeriesIds));
  const metaById = new Map(metaRows.map((m) => [m.id, m]));
  const toDelete: number[] = [];
  for (const seriesId of emptySeriesIds) {
    const refs = seriesRefs.get(seriesId);
    const meta = metaById.get(seriesId);
    const hasProtectedMeta = meta !== undefined && (meta.featuredRank !== null || meta.dateRule !== null);
    if (refs && refs.length > 0) {
      for (const item of deletedRaces.filter((r) => r.seriesId === seriesId)) {
        blocked.push({ code: 'RETIRE_REFERENCED', file: item.file, key: item.key, table: 'race_series', referencedBy: refs });
      }
    } else if (hasProtectedMeta) {
      for (const item of deletedRaces.filter((r) => r.seriesId === seriesId)) {
        blocked.push({ code: 'RETIRE_REFERENCED', file: item.file, key: item.key, table: 'race_series', referencedBy: ['race-series.csv'] });
      }
    } else {
      toDelete.push(seriesId);
    }
  }
  for (const batch of chunks(toDelete)) {
    await tx.delete(raceSeries).where(inArray(raceSeries.id, batch));
  }
}

/** Stands and seats are generated from the venue, so they go with it. Sold seats keep the venue through order_items. */
async function deleteVenuesWithStands(tx: Db, venueIds: number[]): Promise<void> {
  const venueStands = tx.select({ id: stands.id }).from(stands).where(inArray(stands.venueId, venueIds));
  await tx.delete(seats).where(inArray(seats.standId, venueStands));
  await tx.delete(stands).where(inArray(stands.venueId, venueIds));
  await tx.delete(venues).where(inArray(venues.id, venueIds));
}

export async function executeRetirements(
  tx: Db,
  targets: RetireTargets,
  mainRaceByDay: ReadonlyMap<number, MainRaceMeta>,
  lockOpts?: ReconcileDayLockOptions,
): Promise<RetireBlock[]> {
  const fk = await loadIncomingForeignKeys(tx);
  const blocked: RetireBlock[] = [];

  await retireHorseJockeys(tx, fk, targets.horseJockeys, blocked);
  await retireById(
    tx, fk, 'horse_titles', targets.horseTitles,
    async (ids) => { await tx.delete(horseTitles).where(inArray(horseTitles.id, ids)); },
    {}, blocked,
  );
  await retireById(
    tx, fk, 'venue_events', targets.venueEvents,
    async (ids) => { await tx.delete(venueEvents).where(inArray(venueEvents.id, ids)); },
    { excludeInternal: new Set(['venue_event_horses']), children: [{ table: 'venue_event_horses', parentCol: 'event_id' }] },
    blocked,
  );
  await retireRaces(tx, fk, targets.races, mainRaceByDay, blocked, lockOpts);
  await retireById(
    tx, fk, 'jockeys', targets.jockeys,
    async (ids) => { await tx.delete(jockeys).where(inArray(jockeys.id, ids)); },
    {},
    blocked,
  );
  await retireById(
    tx, fk, 'horses', targets.horses,
    async (ids) => { await tx.delete(horses).where(inArray(horses.id, ids)); },
    {},
    blocked,
  );
  await retireById(
    tx, fk, 'venues', targets.venues,
    (ids) => deleteVenuesWithStands(tx, ids),
    { excludeInternal: new Set(['stands']), children: [{ table: 'stands', parentCol: 'venue_id', owned: new Set(['seats']) }] },
    blocked,
  );

  return blocked;
}
