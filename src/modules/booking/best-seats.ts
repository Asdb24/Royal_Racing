import { and, eq, lte, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { lotteries, raceDays, raceDayStands, stands } from '@/db/schema';
import { computeSalesStatus, getStandSeats } from './availability';
import { isBallotBlockingRegularSale } from './ballot-gate';
import { RESERVED_SEATS_PER_ROW } from './layout';
import { getLimits } from './limits';
import type { StandCode, StandSeat } from './types';

export interface FindBestSeatsInput {
  raceDayId: number;
  count: number;
  maxPriceMinor?: number;
  standCode?: StandCode;
  wheelchair?: boolean;
  viewerIsDemo?: boolean;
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
  // E (4) is the preferred center row in the 9-row (A-I) layout.
  return Math.abs(rowIndex - 4);
}

function centerDistance2(startNumber: number, endNumber: number): number {
  return Math.abs(startNumber + endNumber - (RESERVED_SEATS_PER_ROW + 1));
}

interface CandidateScore {
  aislesCrossed: number;
  orphans: number;
  rowDist: number;
  centerDist2: number;
  rowIndex: number;
  startNumber: number;
  seatIds: number[];
}

function isBetterScore(candidate: CandidateScore, best: CandidateScore | null): boolean {
  if (!best) return true;
  if (candidate.aislesCrossed !== best.aislesCrossed) {
    return candidate.aislesCrossed < best.aislesCrossed;
  }
  if (candidate.orphans !== best.orphans) return candidate.orphans < best.orphans;
  if (candidate.rowDist !== best.rowDist) return candidate.rowDist < best.rowDist;
  if (candidate.centerDist2 !== best.centerDist2) return candidate.centerDist2 < best.centerDist2;
  if (candidate.rowIndex !== best.rowIndex) return candidate.rowIndex < best.rowIndex;
  return candidate.startNumber < best.startNumber;
}

function splitContiguousRuns(seats: readonly StandSeat[], wantWheelchair: boolean): StandSeat[][] {
  const grouped = new Map<string, StandSeat[]>();
  for (const seat of seats) {
    if (seat.state !== 'free') continue;
    if (!wantWheelchair && seat.type !== 'standard') continue;
    const list = grouped.get(seat.row) ?? [];
    list.push(seat);
    grouped.set(seat.row, list);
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
  if (!wheelchair) {
    return windowSeats.every((s) => s.type === 'standard');
  }
  if (!windowSeats.some((s) => s.type === 'wheelchair')) return false;
  return windowSeats.every(
    (s) =>
      s.type !== 'companion' ||
      windowSeats.some((w) => w.type === 'wheelchair' && Math.abs(w.number - s.number) === 1),
  );
}

function countWindowOrphans(run: readonly StandSeat[], startIdx: number, count: number): number {
  const firstBlock = run[startIdx]!.block;
  let leftSameBlock = 0;
  for (let i = startIdx - 1; i >= 0 && run[i]!.block === firstBlock; i--) {
    leftSameBlock++;
  }
  const endIdx = startIdx + count - 1;
  const lastBlock = run[endIdx]!.block;
  let rightSameBlock = 0;
  for (let i = endIdx + 1; i < run.length && run[i]!.block === lastBlock; i++) {
    rightSameBlock++;
  }
  return (leftSameBlock === 1 ? 1 : 0) + (rightSameBlock === 1 ? 1 : 0);
}

function evaluateRun(
  run: readonly StandSeat[],
  count: number,
  wantWheelchair: boolean,
  currentBest: CandidateScore | null,
): CandidateScore | null {
  let best = currentBest;
  if (run.length < count) return best;
  const rowIndex = rowLabelToIndex(run[0]!.row);
  const rowDist = rowDistanceToPreferred(rowIndex);

  for (let i = 0; i <= run.length - count; i++) {
    const windowSeats = run.slice(i, i + count);
    const aislesCrossed = windowSeats[count - 1]!.block - windowSeats[0]!.block;
    if (aislesCrossed > 1) continue;
    if (!isWindowEligible(windowSeats, wantWheelchair)) continue;

    const startNumber = windowSeats[0]!.number;
    const endNumber = windowSeats[windowSeats.length - 1]!.number;
    const candidate: CandidateScore = {
      aislesCrossed,
      orphans: countWindowOrphans(run, i, count),
      rowDist,
      centerDist2: centerDistance2(startNumber, endNumber),
      rowIndex,
      startNumber,
      seatIds: windowSeats.map((s) => s.id),
    };
    if (isBetterScore(candidate, best)) {
      best = candidate;
    }
  }
  return best;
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
    best = evaluateRun(run, opts.count, wantWheelchair, best);
  }

  return best ? best.seatIds : null;
}

async function readSaleClock(db: Db, raceDayId: number): Promise<{ asOf: Date; open: boolean }> {
  const [day] = await db
    .select({ status: raceDays.status, firstRaceAt: raceDays.firstRaceAt })
    .from(raceDays)
    .where(eq(raceDays.id, raceDayId));
  const clockRows = await queryRows<{ now: Date | string }>(db, sql`SELECT clock_timestamp() AS now`);
  const asOf = new Date(clockRows[0]!.now);
  if (!day || day.status === 'draft') return { asOf, open: false };
  const { salesCloseMinutes } = await getLimits(db);
  const status = computeSalesStatus(day.status, day.firstRaceAt, asOf, salesCloseMinutes);
  if (status !== 'on_sale') return { asOf, open: false };
  const [lottery] = await db
    .select({ status: lotteries.status, claimEndsAt: lotteries.claimEndsAt })
    .from(lotteries)
    .where(eq(lotteries.raceDayId, raceDayId));
  if (isBallotBlockingRegularSale(lottery ?? null, asOf)) return { asOf, open: false };
  return { asOf, open: true };
}

export async function findBestSeats(
  db: Db,
  input: FindBestSeatsInput,
): Promise<number[] | null> {
  if (!Number.isInteger(input.count) || input.count <= 0) {
    return null;
  }

  const { asOf, open } = await readSaleClock(db, input.raceDayId);
  if (!open) return null;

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

  const waitlistRealm = input.viewerIsDemo === true ? sql`` : sql`AND we.is_demo = false`;
  conditions.push(
    sql`NOT EXISTS (
      SELECT 1 FROM waitlist_entries we
      WHERE we.race_day_id = ${raceDayStands.raceDayId}
        AND we.stand_id = ${raceDayStands.standId}
        AND we.status = 'waiting'
        ${waitlistRealm}
    )`,
  );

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
