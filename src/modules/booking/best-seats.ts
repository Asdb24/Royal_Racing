import { and, eq, lte, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDayStands, stands } from '@/db/schema';
import { getStandSeats } from './availability';
import { RESERVED_BLOCK_SPLIT } from './layout';
import type { StandCode, StandSeat } from './types';

export interface FindBestSeatsInput {
  raceDayId: number;
  count: number;
  maxPriceMinor?: number;
  standCode?: StandCode;
  wheelchair?: boolean;
}

const STAND_RANK: Record<StandCode, number> = {
  finish: 3,
  main: 2,
  bend: 1,
  standing: 0,
};

function rowLabelToIndex(row: string): number {
  let index = 0;
  for (let i = 0; i < row.length; i++) {
    index = index * 26 + (row.charCodeAt(i) - 64);
  }
  return index - 1;
}

function rowDistanceToPreferred(rowIndex: number): number {
  // E (4) and F (5) are the preferred center rows.
  if (rowIndex < 4) return 4 - rowIndex;
  if (rowIndex > 5) return rowIndex - 5;
  return 0;
}

function aisleDistance(block: number, startNumber: number, endNumber: number): number {
  if (block === 1) {
    return Math.abs(RESERVED_BLOCK_SPLIT - endNumber);
  }
  return Math.abs(startNumber - (RESERVED_BLOCK_SPLIT + 1));
}

interface CandidateScore {
  orphans: number;
  rowDist: number;
  aisleDist: number;
  rowIndex: number;
  block: number;
  startNumber: number;
  seatIds: number[];
}

function isBetterScore(candidate: CandidateScore, best: CandidateScore | null): boolean {
  if (!best) return true;
  if (candidate.orphans !== best.orphans) return candidate.orphans < best.orphans;
  if (candidate.rowDist !== best.rowDist) return candidate.rowDist < best.rowDist;
  if (candidate.aisleDist !== best.aisleDist) return candidate.aisleDist < best.aisleDist;
  if (candidate.rowIndex !== best.rowIndex) return candidate.rowIndex < best.rowIndex;
  if (candidate.block !== best.block) return candidate.block < best.block;
  return candidate.startNumber < best.startNumber;
}

function splitContiguousRuns(seats: readonly StandSeat[], wantWheelchair: boolean): StandSeat[][] {
  const grouped = new Map<string, StandSeat[]>();
  for (const seat of seats) {
    if (seat.state !== 'free') continue;
    if (!wantWheelchair && seat.type !== 'standard') continue;
    const key = `${seat.row}|${seat.block}`;
    const list = grouped.get(key) ?? [];
    list.push(seat);
    grouped.set(key, list);
  }

  const runs: StandSeat[][] = [];
  for (const group of grouped.values()) {
    group.sort((a, b) => a.number - b.number);
    let current: StandSeat[] = [];
    for (const seat of group) {
      const prev = current[current.length - 1];
      if (!prev || seat.number === prev.number + 1) {
        current.push(seat);
      } else {
        runs.push(current);
        current = [seat];
      }
    }
    if (current.length > 0) {
      runs.push(current);
    }
  }
  return runs;
}

function isWindowEligible(windowSeats: readonly StandSeat[], wheelchair: boolean): boolean {
  if (wheelchair) {
    return windowSeats.some((s) => s.type === 'wheelchair');
  }
  return windowSeats.every((s) => s.type === 'standard');
}

export function pickBestSeatCluster(
  seats: readonly StandSeat[],
  opts: { count: number; wheelchair?: boolean },
): number[] | null {
  if (!Number.isInteger(opts.count) || opts.count <= 0) {
    return null;
  }
  const wantWheelchair = opts.wheelchair === true;
  const runs = splitContiguousRuns(seats, wantWheelchair);
  let best: CandidateScore | null = null;

  for (const run of runs) {
    if (run.length < opts.count) continue;
    const row = run[0]!.row;
    const block = run[0]!.block;
    const rowIndex = rowLabelToIndex(row);
    const rowDist = rowDistanceToPreferred(rowIndex);

    for (let i = 0; i <= run.length - opts.count; i++) {
      const windowSeats = run.slice(i, i + opts.count);
      if (!isWindowEligible(windowSeats, wantWheelchair)) continue;

      const leftLen = i;
      const rightLen = run.length - (i + opts.count);
      const orphans = (leftLen === 1 ? 1 : 0) + (rightLen === 1 ? 1 : 0);
      const startNumber = windowSeats[0]!.number;
      const endNumber = windowSeats[windowSeats.length - 1]!.number;

      const candidate: CandidateScore = {
        orphans,
        rowDist,
        aisleDist: aisleDistance(block, startNumber, endNumber),
        rowIndex,
        block,
        startNumber,
        seatIds: windowSeats.map((s) => s.id),
      };
      if (isBetterScore(candidate, best)) {
        best = candidate;
      }
    }
  }

  return best ? best.seatIds : null;
}

export async function findBestSeats(
  db: Db,
  input: FindBestSeatsInput,
): Promise<number[] | null> {
  if (!Number.isInteger(input.count) || input.count <= 0) {
    return null;
  }

  const conditions = [
    eq(raceDayStands.raceDayId, input.raceDayId),
    eq(stands.kind, 'reserved'),
  ];
  if (input.maxPriceMinor !== undefined) {
    conditions.push(lte(raceDayStands.priceMinor, input.maxPriceMinor));
  }
  if (input.standCode !== undefined) {
    conditions.push(eq(stands.code, input.standCode));
  }

  const candidateStands = await db
    .select({
      code: stands.code,
      priceMinor: raceDayStands.priceMinor,
    })
    .from(raceDayStands)
    .innerJoin(stands, eq(raceDayStands.standId, stands.id))
    .where(and(...conditions));

  candidateStands.sort((a, b) => {
    if (a.priceMinor !== b.priceMinor) return b.priceMinor - a.priceMinor;
    return STAND_RANK[b.code] - STAND_RANK[a.code];
  });

  const clockRows = await queryRows<{ now: Date | string }>(
    db,
    sql`SELECT clock_timestamp() AS now`,
  );
  const asOf = new Date(clockRows[0]!.now);

  for (const stand of candidateStands) {
    const standSeats = await getStandSeats(db, {
      raceDayId: input.raceDayId,
      standCode: stand.code,
      asOf,
    });
    const picked = pickBestSeatCluster(standSeats, {
      count: input.count,
      wheelchair: input.wheelchair,
    });
    if (picked) {
      return picked;
    }
  }

  return null;
}
