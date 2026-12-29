import { inArray } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { horses, jockeys, venueEvents, venues } from '@/db/schema';
import { chunks } from './batch';
import type { PlannedImport } from './orchestrate-write';
import type { AdminEditConflict, RetireBlock } from './types';

function pushConflicts(
  out: AdminEditConflict[],
  file: string,
  table: string,
  items: readonly { key: string; line?: number }[],
): void {
  for (const item of items) {
    out.push({ file, key: item.key, line: item.line, table });
  }
}

export function collectAdminEditConflicts(planned: PlannedImport): AdminEditConflict[] {
  const conflicts: AdminEditConflict[] = [];
  if (planned.venuePlan) {
    pushConflicts(conflicts, 'venues.csv', 'venues', planned.venuePlan.adminConflicts);
  }
  if (planned.horsePlan) {
    pushConflicts(conflicts, 'horses.csv', 'horses', planned.horsePlan.adminConflicts);
  }
  if (planned.jockeyPlan) {
    pushConflicts(conflicts, 'jockeys.csv', 'jockeys', planned.jockeyPlan.adminConflicts);
  }
  if (planned.venueEventPlan) {
    for (const c of planned.venueEventPlan.adminConflicts) {
      conflicts.push(c);
    }
  }
  return conflicts;
}

async function checkAdminEditedIds(
  tx: Db,
  tableName: string,
  file: string,
  items: readonly { id: number; key: string }[],
  loadRows: (ids: number[]) => Promise<Array<{ id: number; editedByAdminAt: Date | null }>>,
  blocks: RetireBlock[],
): Promise<void> {
  if (items.length === 0) return;
  const keyById = new Map(items.map((i) => [i.id, i.key]));
  for (const batch of chunks(items.map((i) => i.id))) {
    const rows = await loadRows(batch);
    for (const r of rows) {
      if (r.editedByAdminAt !== null) {
        const key = keyById.get(r.id) ?? String(r.id);
        blocks.push({
          file,
          key,
          table: tableName,
          referencedBy: ['admin'],
          reason: `${file} [${key}] đã được quản trị viên sửa hoặc thêm; bật ghi đè chỉnh sửa quản trị nếu muốn gỡ`,
        });
      }
    }
  }
}

export async function findAdminProtectedRetireBlocks(
  tx: Db,
  planned: PlannedImport,
): Promise<RetireBlock[]> {
  const blocks: RetireBlock[] = [];
  if (planned.venuePlan && planned.existingVenues) {
    const items = planned.venuePlan.missing
      .map((slug) => ({ slug, cur: planned.existingVenues!.bySlug.get(slug) }))
      .filter((x): x is { slug: string; cur: NonNullable<typeof x.cur> } => Boolean(x.cur))
      .map((x) => ({ id: x.cur.id, key: x.slug }));
    await checkAdminEditedIds(
      tx, 'venues', 'venues.csv', items,
      (ids) => tx.select({ id: venues.id, editedByAdminAt: venues.editedByAdminAt }).from(venues).where(inArray(venues.id, ids)),
      blocks,
    );
  }
  if (planned.horsePlan && planned.existingHorses) {
    const items = planned.horsePlan.missing
      .map((slug) => ({ slug, cur: planned.existingHorses!.bySlug.get(slug) }))
      .filter((x): x is { slug: string; cur: NonNullable<typeof x.cur> } => Boolean(x.cur))
      .map((x) => ({ id: x.cur.id, key: x.slug }));
    await checkAdminEditedIds(
      tx, 'horses', 'horses.csv', items,
      (ids) => tx.select({ id: horses.id, editedByAdminAt: horses.editedByAdminAt }).from(horses).where(inArray(horses.id, ids)),
      blocks,
    );
  }
  if (planned.jockeyPlan && planned.existingJockeys) {
    const items = planned.jockeyPlan.missing
      .map((slug) => ({ slug, cur: planned.existingJockeys!.bySlug.get(slug) }))
      .filter((x): x is { slug: string; cur: NonNullable<typeof x.cur> } => Boolean(x.cur))
      .map((x) => ({ id: x.cur.id, key: x.slug }));
    await checkAdminEditedIds(
      tx, 'jockeys', 'jockeys.csv', items,
      (ids) => tx.select({ id: jockeys.id, editedByAdminAt: jockeys.editedByAdminAt }).from(jockeys).where(inArray(jockeys.id, ids)),
      blocks,
    );
  }
  if (planned.venueEventPlan && planned.existingVenueEvents) {
    for (const fp of planned.venueEventPlan.filePlans) {
      const items = fp.report.missing
        .map((key) => ({ key, cur: planned.existingVenueEvents!.byKey.get(key) }))
        .filter((x): x is { key: string; cur: NonNullable<typeof x.cur> } => Boolean(x.cur))
        .map((x) => ({ id: x.cur.id, key: x.key }));
      await checkAdminEditedIds(
        tx, 'venue_events', fp.report.file, items,
        (ids) => tx.select({ id: venueEvents.id, editedByAdminAt: venueEvents.editedByAdminAt }).from(venueEvents).where(inArray(venueEvents.id, ids)),
        blocks,
      );
    }
  }
  return blocks;
}
