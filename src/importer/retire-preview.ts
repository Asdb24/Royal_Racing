import { inArray, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { horses, jockeys } from '@/db/schema';
import {
  findReferencingSourcesById,
  findReferencingSourcesForPairs,
  findReferencingSourcesViaChild,
  loadIncomingForeignKeys,
} from './fk-refs';
import type { PlannedImport } from './orchestrate-write';
import { notInIds, notInPairs, previewRaces } from './retire-preview-races';
import type { FkContext, MainRaceMeta } from './retire-safety';
import type { RetireItem, RetireTargets } from './retire-targets';
import type { RetireBlock } from './types';

function mergeIdRefs(target: Map<number, Set<string>>, additions: ReadonlyMap<number, string[]>): void {
  for (const [id, refs] of additions) {
    const set = target.get(id) ?? new Set<string>();
    for (const r of refs) set.add(r);
    target.set(id, set);
  }
}

function recordBlocks(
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

async function checkHorseJockeys(
  tx: Db,
  fk: FkContext,
  targets: RetireTargets['horseJockeys'],
  blocked: RetireBlock[],
): Promise<Array<[number, number]>> {
  if (targets.length === 0) return [];
  const hRows = await tx.select({ id: horses.id, slug: horses.slug }).from(horses).where(inArray(horses.slug, [...new Set(targets.map((t) => t.horseSlug))]));
  const jRows = await tx.select({ id: jockeys.id, slug: jockeys.slug }).from(jockeys).where(inArray(jockeys.slug, [...new Set(targets.map((t) => t.jockeySlug))]));
  const hIdBySlug = new Map(hRows.map((r) => [r.slug, r.id]));
  const jIdBySlug = new Map(jRows.map((r) => [r.slug, r.id]));
  const resolved = targets
    .map((t) => ({ item: t, hId: hIdBySlug.get(t.horseSlug), jId: jIdBySlug.get(t.jockeySlug) }))
    .filter((r): r is { item: typeof targets[number]; hId: number; jId: number } => r.hId !== undefined && r.jId !== undefined);
  const refsByPair = await findReferencingSourcesForPairs(
    tx, fk.edges, fk.currentSchema, 'horse_jockeys', 'horse_id', 'jockey_id',
    resolved.map((r) => [r.hId, r.jId] as const),
  );
  const unblocked: Array<[number, number]> = [];
  for (const r of resolved) {
    const refs = refsByPair.get(`${r.hId}|${r.jId}`);
    if (refs && refs.length > 0) blocked.push({ code: 'RETIRE_REFERENCED', file: r.item.file, key: r.item.key, table: 'horse_jockeys', referencedBy: refs });
    else unblocked.push([r.hId, r.jId]);
  }
  return unblocked;
}

function collectRemovedEventHorsePairs(planned: PlannedImport): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  if (!planned.venueEventPlan || !planned.existingVenueEvents || !planned.existingHorses) return pairs;
  for (const sync of planned.venueEventPlan.linkSyncs) {
    const ev = planned.existingVenueEvents.byKey.get(sync.key);
    if (!ev) continue;
    for (const slug of sync.toRemoveSlugs) {
      const h = planned.existingHorses.bySlug.get(slug);
      if (h) pairs.push([ev.id, h.id]);
    }
  }
  return pairs;
}

async function previewCatalogAndVenueBlocks(
  tx: Db,
  fk: FkContext,
  planned: PlannedImport,
  targets: RetireTargets,
  state: { unblockedPairs: Array<[number, number]>; unblockedTitleIds: number[]; unblockedEventIds: number[]; deletedRaceDayIds: number[] },
  blocked: RetireBlock[],
): Promise<void> {
  const hjPairPred = notInPairs('s.horse_id', 's.jockey_id', state.unblockedPairs);
  if (targets.jockeys.length > 0) {
    const ex = new Map<string, SQL>();
    if (hjPairPred) ex.set('horse_jockeys', hjPairPred);
    const refs = new Map<number, Set<string>>();
    mergeIdRefs(refs, await findReferencingSourcesById(tx, fk.edges, fk.currentSchema, 'jockeys', targets.jockeys.map((i) => i.id), undefined, ex));
    recordBlocks(targets.jockeys, refs, 'jockeys', blocked);
  }
  if (targets.horses.length > 0) {
    const ex = new Map<string, SQL>();
    const titlePred = notInIds('s.id', state.unblockedTitleIds);
    if (titlePred) ex.set('horse_titles', titlePred);
    if (hjPairPred) ex.set('horse_jockeys', hjPairPred);
    const vehPreds = [
      notInIds('s.event_id', state.unblockedEventIds),
      notInPairs('s.event_id', 's.horse_id', collectRemovedEventHorsePairs(planned)),
    ].filter((p): p is SQL => p !== undefined);
    if (vehPreds.length > 0) ex.set('venue_event_horses', sql.join(vehPreds, sql` AND `));
    const refs = new Map<number, Set<string>>();
    mergeIdRefs(refs, await findReferencingSourcesById(tx, fk.edges, fk.currentSchema, 'horses', targets.horses.map((i) => i.id), undefined, ex));
    recordBlocks(targets.horses, refs, 'horses', blocked);
  }
  if (targets.venues.length > 0) {
    const ex = new Map<string, SQL>();
    const evPred = notInIds('s.id', state.unblockedEventIds);
    const rdPred = notInIds('s.id', state.deletedRaceDayIds);
    const childRdPred = notInIds('s.race_day_id', state.deletedRaceDayIds);
    if (evPred) ex.set('venue_events', evPred);
    if (rdPred) ex.set('race_days', rdPred);
    if (childRdPred) {
      ex.set('race_day_stands', childRdPred);
      ex.set('race_day_add_ons', childRdPred);
    }
    const ids = targets.venues.map((i) => i.id);
    const refs = new Map<number, Set<string>>();
    mergeIdRefs(refs, await findReferencingSourcesById(tx, fk.edges, fk.currentSchema, 'venues', ids, new Set(['stands']), ex));
    mergeIdRefs(refs, await findReferencingSourcesViaChild(tx, fk.edges, fk.currentSchema, 'stands', 'venue_id', ids, new Set(['seats']), ex));
    recordBlocks(targets.venues, refs, 'venues', blocked);
  }
}

export async function previewRetirements(
  tx: Db,
  planned: PlannedImport,
  targets: RetireTargets,
  mainRaceByDay: ReadonlyMap<number, MainRaceMeta>,
  nowIso: string,
): Promise<{ blocked: RetireBlock[]; emptiedRaceDayIds: number[] }> {
  const fk = await loadIncomingForeignKeys(tx);
  const blocked: RetireBlock[] = [];
  const unblockedPairs = await checkHorseJockeys(tx, fk, targets.horseJockeys, blocked);

  const titleRefs = new Map<number, Set<string>>();
  if (targets.horseTitles.length > 0) {
    mergeIdRefs(titleRefs, await findReferencingSourcesById(tx, fk.edges, fk.currentSchema, 'horse_titles', targets.horseTitles.map((i) => i.id)));
  }
  const unblockedTitleIds = recordBlocks(targets.horseTitles, titleRefs, 'horse_titles', blocked).map((i) => i.id);

  const eventRefs = new Map<number, Set<string>>();
  if (targets.venueEvents.length > 0) {
    const ids = targets.venueEvents.map((i) => i.id);
    mergeIdRefs(eventRefs, await findReferencingSourcesById(tx, fk.edges, fk.currentSchema, 'venue_events', ids, new Set(['venue_event_horses'])));
    mergeIdRefs(eventRefs, await findReferencingSourcesViaChild(tx, fk.edges, fk.currentSchema, 'venue_event_horses', 'event_id', ids));
  }
  const unblockedEventIds = recordBlocks(targets.venueEvents, eventRefs, 'venue_events', blocked).map((i) => i.id);

  const { deletedRaceDayIds, emptiedRaceDayIds } = await previewRaces(tx, fk, planned, targets.races, mainRaceByDay, nowIso, blocked);
  await previewCatalogAndVenueBlocks(tx, fk, planned, targets, { unblockedPairs, unblockedTitleIds, unblockedEventIds, deletedRaceDayIds }, blocked);
  return { blocked, emptiedRaceDayIds };
}
