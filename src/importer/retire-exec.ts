import { inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import {
  horseJockeys,
  horses,
  horseTitles,
  jockeys,
  races,
  raceSeries,
  venueEvents,
  venues,
} from '@/db/schema';
import { chunks } from './batch';
import {
  findReferencingSourcesById,
  findReferencingSourcesForPairs,
  findReferencingSourcesViaChild,
  loadIncomingForeignKeys,
  type ForeignKeyEdge,
} from './fk-refs';
import { reconcileDepartedRaceDays } from './race-day-reconcile';
import type { RetireItem, RetireRaceItem, RetireTargets } from './retire-targets';
import type { RetireBlock } from './types';

interface FkContext {
  currentSchema: string;
  edges: ForeignKeyEdge[];
}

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
      blocked.push({ file: item.file, key: item.key, table, referencedBy: [...refs].sort() });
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
      blocked.push({ file: r.item.file, key: r.item.key, table: 'horse_jockeys', referencedBy: refs });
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
    children?: readonly { table: string; parentCol: string }[];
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
      await findReferencingSourcesViaChild(tx, fk.edges, fk.currentSchema, child.table, child.parentCol, ids),
    );
  }
  const unblocked = recordBlockedItems(items, refsById, tableName, blocked);
  for (const batch of chunks(unblocked.map((i) => i.id))) {
    await deleteBatch(batch);
  }
}

async function findEmptyDayIds(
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

async function retireRaces(
  tx: Db,
  fk: FkContext,
  items: readonly RetireRaceItem[],
  blocked: RetireBlock[],
): Promise<void> {
  if (items.length === 0) return;
  const raceRefs = await findReferencingSourcesById(tx, fk.edges, fk.currentSchema, 'races', items.map((i) => i.id));
  const emptyDayIds = await findEmptyDayIds(tx, items);
  const emptyDayRefs = new Map<number, Set<string>>();
  if (emptyDayIds.length > 0) {
    mergeIdRefs(
      emptyDayRefs,
      await findReferencingSourcesById(tx, fk.edges, fk.currentSchema, 'race_days', emptyDayIds, new Set(['races', 'race_day_stands'])),
    );
    mergeIdRefs(
      emptyDayRefs,
      await findReferencingSourcesViaChild(tx, fk.edges, fk.currentSchema, 'race_day_stands', 'race_day_id', emptyDayIds),
    );
  }

  const unblocked: RetireRaceItem[] = [];
  for (const item of items) {
    const combined = new Set<string>([...(raceRefs.get(item.id) ?? []), ...(emptyDayRefs.get(item.raceDayId) ?? [])]);
    if (combined.size > 0) {
      blocked.push({ file: item.file, key: item.key, table: 'races', referencedBy: [...combined].sort() });
    } else {
      unblocked.push(item);
    }
  }
  for (const batch of chunks(unblocked.map((i) => i.id))) {
    await tx.delete(races).where(inArray(races.id, batch));
  }
  await reconcileDepartedRaceDays(tx, new Set(unblocked.map((i) => i.raceDayId)));

  const candidateSeriesIds = [...new Set(unblocked.map((i) => i.seriesId))];
  await cleanupEmptyRaceSeries(tx, fk, candidateSeriesIds, unblocked, blocked);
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
  const toDelete: number[] = [];
  for (const seriesId of emptySeriesIds) {
    const refs = seriesRefs.get(seriesId);
    if (refs && refs.length > 0) {
      for (const item of deletedRaces.filter((r) => r.seriesId === seriesId)) {
        blocked.push({ file: item.file, key: item.key, table: 'race_series', referencedBy: refs });
      }
    } else {
      toDelete.push(seriesId);
    }
  }
  for (const batch of chunks(toDelete)) {
    await tx.delete(raceSeries).where(inArray(raceSeries.id, batch));
  }
}

export async function executeRetirements(tx: Db, targets: RetireTargets): Promise<RetireBlock[]> {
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
  await retireRaces(tx, fk, targets.races, blocked);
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
    async (ids) => { await tx.delete(venues).where(inArray(venues.id, ids)); },
    { excludeInternal: new Set(['stands']), children: [{ table: 'stands', parentCol: 'venue_id' }] },
    blocked,
  );

  return blocked;
}
