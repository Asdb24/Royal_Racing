import type { SeatSpec, SeatType, StandKind } from './types';

export const RESERVED_SEATS_PER_ROW = 20;
export const RESERVED_BLOCK_SIZE = 5;
export const RESERVED_BLOCKS_PER_ROW = 4;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function rowLabel(index: number): string {
  if (index < ALPHABET.length) {
    return ALPHABET[index]!;
  }
  const first = Math.floor(index / ALPHABET.length) - 1;
  const second = index % ALPHABET.length;
  return `${ALPHABET[first]!}${ALPHABET[second]!}`;
}

function reservedSeatType(rowIndex: number, seatNumber: number, rowCount: number): SeatType {
  if (rowIndex !== 0 || rowCount < 4) {
    return 'standard';
  }
  if (seatNumber === 1 || seatNumber === rowCount) {
    return 'wheelchair';
  }
  if (seatNumber === 2 || seatNumber === rowCount - 1) {
    return 'companion';
  }
  return 'standard';
}

export function buildStandSeats(stand: { kind: StandKind; capacity: number }): SeatSpec[] {
  if (!Number.isInteger(stand.capacity) || stand.capacity <= 0) {
    throw new Error(`Stand capacity must be a positive integer, got ${stand.capacity}`);
  }

  if (stand.kind === 'general') {
    return Array.from({ length: stand.capacity }, (_, idx) => ({
      block: 1 as const,
      row: 'S',
      number: idx + 1,
      type: 'standard' as const,
    }));
  }

  const seats: SeatSpec[] = [];
  let remaining = stand.capacity;
  let rowIndex = 0;

  while (remaining > 0) {
    const rowCount = Math.min(RESERVED_SEATS_PER_ROW, remaining);
    const row = rowLabel(rowIndex);
    for (let num = 1; num <= rowCount; num++) {
      const block = (Math.floor((num - 1) / RESERVED_BLOCK_SIZE) + 1) as 1 | 2 | 3 | 4;
      seats.push({
        block,
        row,
        number: num,
        type: reservedSeatType(rowIndex, num, rowCount),
      });
    }
    remaining -= rowCount;
    rowIndex++;
  }

  return seats;
}
