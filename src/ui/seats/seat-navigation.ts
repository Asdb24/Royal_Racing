import { formatMoneyMinor } from './format-money';
import { SEAT_ROWS, SEATS_PER_ROW, rowIndex, seatKey } from './geometry';
import { formatLabel, type SeatLabels } from './labels';
import type { CurrencyCode, SeatFocusTarget, SeatItem, SeatLocale } from './types';

function findNextInRow(
  rIdx: number,
  col: number,
  step: -1 | 1,
  availableKeys: ReadonlySet<string>,
): string | null {
  const row = SEAT_ROWS[rIdx];
  if (!row) return null;
  for (let c = col + step; c >= 1 && c <= SEATS_PER_ROW; c += step) {
    const candidate = seatKey(row, c);
    if (availableKeys.has(candidate)) return candidate;
  }
  return null;
}

function findNextInColumn(
  rIdx: number,
  col: number,
  step: -1 | 1,
  availableKeys: ReadonlySet<string>,
): string | null {
  for (let r = rIdx + step; r >= 0 && r < SEAT_ROWS.length; r += step) {
    const row = SEAT_ROWS[r];
    if (!row) continue;
    const candidate = seatKey(row, col);
    if (availableKeys.has(candidate)) return candidate;
  }
  return null;
}

function parseSeatKey(key: string): { rIdx: number; col: number } | null {
  const match = /^([A-Ia-i])(\d+)$/.exec(key.trim());
  if (!match) return null;
  const rIdx = rowIndex(match[1] ?? '');
  const col = Number.parseInt(match[2] ?? '', 10);
  if (rIdx < 0 || !Number.isInteger(col) || col < 1 || col > SEATS_PER_ROW) {
    return null;
  }
  return { rIdx, col };
}

function findBoundaryKey(availableKeys: ReadonlySet<string>, fromEnd: boolean): string | null {
  const rows = fromEnd ? [...SEAT_ROWS].reverse() : [...SEAT_ROWS];
  for (const row of rows) {
    const start = fromEnd ? SEATS_PER_ROW : 1;
    const end = fromEnd ? 0 : SEATS_PER_ROW + 1;
    const step = fromEnd ? -1 : 1;
    for (let c = start; c !== end; c += step) {
      const candidate = seatKey(row, c);
      if (availableKeys.has(candidate)) return candidate;
    }
  }
  return null;
}

export function resolveSeatKeyMove(
  currentKey: string,
  key: string,
  ctrlOrMeta: boolean,
  availableKeys: ReadonlySet<string>,
): string | null {
  const parsed = parseSeatKey(currentKey);
  if (!parsed) return null;
  const { rIdx, col } = parsed;

  switch (key) {
    case 'ArrowRight':
      return findNextInRow(rIdx, col, 1, availableKeys) ?? currentKey;
    case 'ArrowLeft':
      return findNextInRow(rIdx, col, -1, availableKeys) ?? currentKey;
    case 'ArrowDown':
      return findNextInColumn(rIdx, col, 1, availableKeys) ?? currentKey;
    case 'ArrowUp':
      return findNextInColumn(rIdx, col, -1, availableKeys) ?? currentKey;
    case 'Home':
      return ctrlOrMeta
        ? (findBoundaryKey(availableKeys, false) ?? currentKey)
        : (findNextInRow(rIdx, 0, 1, availableKeys) ?? currentKey);
    case 'End':
      return ctrlOrMeta
        ? (findBoundaryKey(availableKeys, true) ?? currentKey)
        : (findNextInRow(rIdx, SEATS_PER_ROW + 1, -1, availableKeys) ?? currentKey);
    default:
      return null;
  }
}

export function getInitialActiveSeatKey(
  seats: readonly SeatItem[],
  activeSeat: SeatFocusTarget | null,
  selectedIds: ReadonlySet<number | string>,
): string | null {
  if (seats.length === 0) return null;
  const byKey = new Map<string, SeatItem>();
  for (const seat of seats) {
    const key = seatKey(seat.row, seat.number);
    if (!byKey.has(key)) byKey.set(key, seat);
  }
  if (activeSeat) {
    const targetKey = seatKey(activeSeat.row, activeSeat.number);
    if (byKey.has(targetKey)) return targetKey;
  }
  for (const seat of seats) {
    if (selectedIds.has(seat.id)) return seatKey(seat.row, seat.number);
  }
  for (const seat of seats) {
    if (seat.state === 'free') return seatKey(seat.row, seat.number);
  }
  const first = seats[0];
  return first ? seatKey(first.row, first.number) : null;
}

export function formatSeatAriaLabel(
  seat: SeatItem,
  standName: string,
  priceMinor: number | undefined,
  currency: CurrencyCode,
  locale: SeatLocale,
  labels: SeatLabels,
): string {
  const typeLabel = labels.seatTypes[seat.type];
  const stateLabel = labels.states[seat.state];
  if (priceMinor === undefined || !Number.isFinite(priceMinor)) {
    return formatLabel(labels.map.seatAriaNoPrice, {
      stand: standName,
      row: seat.row,
      number: seat.number,
      type: typeLabel,
      state: stateLabel,
    });
  }
  return formatLabel(labels.map.seatAria, {
    stand: standName,
    row: seat.row,
    number: seat.number,
    type: typeLabel,
    price: formatMoneyMinor(priceMinor, currency, locale),
    state: stateLabel,
  });
}
