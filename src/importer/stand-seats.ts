import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { buildStandSeats } from '@/modules/booking';
import { chunks } from './batch';
import type { StandRecord } from './venues';

const SEAT_JSON_BATCH_SIZE = 20_000;

export async function ensureStandSeats(
  tx: Db,
  standsByVenueId: ReadonlyMap<number, readonly StandRecord[]>,
): Promise<void> {
  const allStands = [...standsByVenueId.values()].flat();
  if (allStands.length === 0) return;

  const existingRows = await queryRows<{ stand_id: number }>(
    tx,
    sql`SELECT DISTINCT stand_id FROM seats`,
  );
  const existingStandIds = new Set(existingRows.map((r) => Number(r.stand_id)));

  const missingRows: Array<{
    stand_id: number;
    block: number;
    row: string;
    number: number;
    type: string;
  }> = [];

  for (const stand of allStands) {
    if (existingStandIds.has(stand.id)) continue;
    for (const spec of buildStandSeats({ kind: stand.kind, capacity: stand.capacity })) {
      missingRows.push({
        stand_id: stand.id,
        block: spec.block,
        row: spec.row,
        number: spec.number,
        type: spec.type,
      });
    }
  }

  for (const batch of chunks(missingRows, SEAT_JSON_BATCH_SIZE)) {
    const payload = JSON.stringify(batch);
    await tx.execute(sql`
      INSERT INTO seats (stand_id, block, row, number, type)
      SELECT r.stand_id, r.block, r.row, r.number, r.type::seat_type
      FROM jsonb_to_recordset(${payload}::jsonb)
        AS r(stand_id int, block int, row text, number int, type text)
      ON CONFLICT (stand_id, row, number) DO NOTHING
    `);
  }
}
