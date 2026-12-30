import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import {
  pickBestSeatCluster,
  type SeatType,
  type StandKind,
  type StandSeat,
} from '@/modules/booking';

export interface PickedWaitlistSeats {
  seatIds: number[];
  includesWheelchairSeats: boolean;
}

function rowLabelToIndex(row: string): number {
  let index = 0;
  for (let i = 0; i < row.length; i++) {
    index = index * 26 + (row.charCodeAt(i) - 64);
  }
  return index - 1;
}

function rankScatteredSeat(a: StandSeat, b: StandSeat): number {
  const rowDistA = Math.abs(rowLabelToIndex(a.row) - 4);
  const rowDistB = Math.abs(rowLabelToIndex(b.row) - 4);
  if (rowDistA !== rowDistB) return rowDistA - rowDistB;
  const centerDistA = Math.abs(a.number * 2 - 21);
  const centerDistB = Math.abs(b.number * 2 - 21);
  if (centerDistA !== centerDistB) return centerDistA - centerDistB;
  if (a.row !== b.row) return a.row.localeCompare(b.row);
  return a.number - b.number;
}

function pickReservedFallback(freeSeats: readonly StandSeat[], quantity: number): PickedWaitlistSeats | null {
  const standards = freeSeats.filter((s) => s.type === 'standard').sort(rankScatteredSeat);
  const chosen: StandSeat[] = standards.slice(0, quantity);
  let includesWheelchairSeats = false;
  if (chosen.length === quantity) {
    return { seatIds: chosen.map((s) => Number(s.id)).sort((a, b) => a - b), includesWheelchairSeats: false };
  }

  const wheelchairs = freeSeats.filter((s) => s.type === 'wheelchair').sort(rankScatteredSeat);
  const companions = freeSeats.filter((s) => s.type === 'companion');
  const usedCompanionIds = new Set<number>();

  for (const wc of wheelchairs) {
    if (chosen.length >= quantity) break;
    chosen.push(wc);
    includesWheelchairSeats = true;
    for (const pair of companions) {
      if (chosen.length >= quantity) break;
      const pairId = Number(pair.id);
      if (usedCompanionIds.has(pairId) || pair.row !== wc.row || Math.abs(pair.number - wc.number) !== 1) {
        continue;
      }
      usedCompanionIds.add(pairId);
      chosen.push(pair);
    }
  }

  if (chosen.length < quantity) return null;
  const hasUnpairedCompanion = chosen.some(
    (seat) =>
      seat.type === 'companion' &&
      !chosen.some(
        (other) =>
          other.type === 'wheelchair' &&
          other.row === seat.row &&
          Math.abs(other.number - seat.number) === 1,
      ),
  );
  if (hasUnpairedCompanion) return null;

  return {
    seatIds: chosen.map((s) => Number(s.id)).sort((a, b) => a - b),
    includesWheelchairSeats,
  };
}

async function pickGeneralWaitlistSeats(
  tx: Db,
  raceDayId: number,
  standId: number,
  quantity: number,
  nowIso: string,
): Promise<PickedWaitlistSeats | null> {
  const rows = await queryRows<{ id: number }>(
    tx,
    sql`
      SELECT s.id
      FROM seats s
      WHERE s.stand_id = ${standId}
        AND NOT EXISTS (
          SELECT 1 FROM seat_claims sc
          WHERE sc.race_day_id = ${raceDayId}
            AND sc.seat_id = s.id
            AND (sc.state IN ('sold', 'waitlist_held') OR sc.expires_at > ${nowIso}::timestamptz)
        )
      ORDER BY s.id ASC
      LIMIT ${quantity}
    `,
  );
  if (rows.length < quantity) return null;
  return { seatIds: rows.map((r) => Number(r.id)), includesWheelchairSeats: false };
}

export async function pickWaitlistSeats(
  tx: Db,
  input: { raceDayId: number; standId: number; quantity: number; now: Date },
): Promise<PickedWaitlistSeats | null> {
  const nowIso = input.now.toISOString();
  const [stand] = await queryRows<{ kind: StandKind }>(
    tx,
    sql`SELECT kind FROM stands WHERE id = ${input.standId}`,
  );
  if (!stand) return null;
  if (stand.kind === 'general') {
    return pickGeneralWaitlistSeats(tx, input.raceDayId, input.standId, input.quantity, nowIso);
  }

  const rows = await queryRows<{
    id: number;
    row: string;
    number: number;
    block: number;
    type: SeatType;
    is_free: boolean;
  }>(
    tx,
    sql`
      SELECT
        s.id, s.row, s.number, s.block, s.type,
        (sc.seat_id IS NULL OR (sc.state = 'held' AND sc.expires_at <= ${nowIso}::timestamptz)) AS is_free
      FROM seats s
      LEFT JOIN seat_claims sc ON sc.race_day_id = ${input.raceDayId} AND sc.seat_id = s.id
      WHERE s.stand_id = ${input.standId}
      ORDER BY s.row ASC, s.number ASC
    `,
  );
  const standSeats: StandSeat[] = rows.map((r) => ({
    id: Number(r.id),
    row: r.row,
    number: Number(r.number),
    block: Number(r.block),
    type: r.type,
    state: r.is_free ? 'free' : 'held',
  }));
  const cluster = pickBestSeatCluster(standSeats, { count: input.quantity, wheelchair: false });
  if (cluster) {
    return { seatIds: [...cluster].sort((a, b) => a - b), includesWheelchairSeats: false };
  }
  return pickReservedFallback(
    standSeats.filter((s) => s.state === 'free'),
    input.quantity,
  );
}
