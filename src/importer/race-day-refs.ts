import type { Db } from '@/db/client';
import {
  findReferencingSourcesById,
  findReferencingSourcesViaChild,
  loadIncomingForeignKeys,
} from './fk-refs';

const RACE_DAY_INTERNAL_TABLES = new Set(['races', 'race_day_stands', 'race_day_add_ons']);

/**
 * Discovers external foreign-key references pointing to `race_days` or
 * `race_day_stands` (excluding owned internal tables `races` and
 * `race_day_stands`) and returns the subset of `raceDayIds` currently in use.
 * Kept isolated so Phase 3 booking tables can plug in or override cleanly.
 */
export async function findReferencedRaceDayIds(
  tx: Db,
  raceDayIds: readonly number[],
): Promise<Set<number>> {
  const referenced = new Set<number>();
  if (raceDayIds.length === 0) return referenced;

  const { currentSchema, edges } = await loadIncomingForeignKeys(tx);
  const direct = await findReferencingSourcesById(
    tx,
    edges,
    currentSchema,
    'race_days',
    raceDayIds,
    RACE_DAY_INTERNAL_TABLES,
  );
  for (const id of direct.keys()) {
    referenced.add(id);
  }

  const viaStands = await findReferencingSourcesViaChild(
    tx,
    edges,
    currentSchema,
    'race_day_stands',
    'race_day_id',
    raceDayIds,
  );
  for (const id of viaStands.keys()) {
    referenced.add(id);
  }

  const viaAddOns = await findReferencingSourcesViaChild(
    tx,
    edges,
    currentSchema,
    'race_day_add_ons',
    'race_day_id',
    raceDayIds,
  );
  for (const id of viaAddOns.keys()) {
    referenced.add(id);
  }

  return referenced;
}
