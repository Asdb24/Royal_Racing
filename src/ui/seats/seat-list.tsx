'use client';

import { useId, useMemo, useState } from 'react';
import { DEFAULT_BOOKING_LIMITS } from '@/lib/booking-limits';
import { SEAT_ROWS, seatKey } from './geometry';
import { formatLabel, type SeatLabels } from './labels';
import { SeatChipIcon } from './seat-glyphs';
import styles from './seat-list.module.css';
import shared from './shared.module.css';
import { formatSeatAriaLabel } from './seat-navigation';
import type {
  CurrencyCode,
  SeatFocusTarget,
  SeatItem,
  SeatLocale,
  SeatState,
} from './types';

function groupSeatsByRow(seats: readonly SeatItem[]): Map<string, SeatItem[]> {
  const map = new Map<string, SeatItem[]>();
  const seen = new Set<string>();
  for (const row of SEAT_ROWS) {
    map.set(row, []);
  }
  for (const seat of seats) {
    const normalizedRow = seat.row.trim().toUpperCase();
    const key = seatKey(normalizedRow, seat.number);
    if (seen.has(key)) continue;
    seen.add(key);
    const bucket = map.get(normalizedRow);
    if (bucket) bucket.push({ ...seat, row: normalizedRow });
  }
  for (const bucket of map.values()) {
    bucket.sort((a, b) => a.number - b.number);
  }
  return map;
}

export interface SeatListProps {
  seats: readonly SeatItem[];
  selectedIds: ReadonlySet<number | string>;
  standName: string;
  priceMinor?: number;
  currency?: CurrencyCode;
  locale: SeatLocale;
  labels: SeatLabels;
  maxSeats?: number;
  activeSeat?: SeatFocusTarget | null;
  onToggleSeat: (seat: SeatItem) => void;
  onActiveSeatChange?: (seat: SeatItem) => void;
  onLimitReached?: (maxSeats: number) => void;
  errorMessage?: string | null;
}

export function SeatList({
  seats,
  selectedIds,
  standName,
  priceMinor,
  currency = 'USD',
  locale,
  labels,
  maxSeats = DEFAULT_BOOKING_LIMITS.ticketsPerDay,
  activeSeat = null,
  onToggleSeat,
  onActiveSeatChange,
  onLimitReached,
  errorMessage = null,
}: SeatListProps) {
  const selectId = useId();
  const [userRow, setUserRow] = useState<{ row: string; forActiveRow: string }>({
    row: SEAT_ROWS[0],
    forActiveRow: '',
  });
  const [statusMessage, setStatusMessage] = useState('');
  const [limitAttempted, setLimitAttempted] = useState(false);

  const groupedByRow = useMemo(() => groupSeatsByRow(seats), [seats]);
  const propActiveRow = activeSeat?.row ? activeSeat.row.trim().toUpperCase() : '';
  const selectedRow =
    propActiveRow && propActiveRow !== userRow.forActiveRow && groupedByRow.has(propActiveRow)
      ? propActiveRow
      : userRow.row;
  const rowSeats = groupedByRow.get(selectedRow) ?? [];

  function handleChipClick(seat: SeatItem): void {
    const isSelected = selectedIds.has(seat.id);
    onActiveSeatChange?.(seat);
    if (!isSelected && (seat.state === 'sold' || seat.state === 'held' || seat.state === 'waitlist_held')) {
      setStatusMessage(
        formatLabel(labels.map.unavailableAnnounce, {
          seat: seatKey(seat.row, seat.number),
          state: labels.states[seat.state],
        }),
      );
      return;
    }
    if (!isSelected && selectedIds.size >= maxSeats) {
      setLimitAttempted(true);
      onLimitReached?.(maxSeats);
      return;
    }
    setLimitAttempted(false);
    const nextCount = isSelected ? selectedIds.size - 1 : selectedIds.size + 1;
    setStatusMessage(
      formatLabel(isSelected ? labels.map.removedAnnounce : labels.map.selectedAnnounce, {
        seat: seatKey(seat.row, seat.number),
        count: nextCount,
        max: maxSeats,
      }),
    );
    onToggleSeat(seat);
  }

  const showLimitAlert = limitAttempted && selectedIds.size >= maxSeats;
  const shownAlert =
    errorMessage ??
    (showLimitAlert ? formatLabel(labels.alerts.maxSeatsReached, { max: maxSeats }) : null);

  return (
    <div className={styles.listRoot}>
      <div className={styles.listHeader}>
        <label htmlFor={selectId} className={styles.rowControl}>
          <span className={styles.listHeading}>{labels.list.heading}</span>
          <span className={shared.srOnly}>{labels.list.rowLabel}</span>
        </label>
        <select
          id={selectId}
          className={styles.rowSelect}
          value={selectedRow}
          onChange={(event) =>
            setUserRow({ row: event.target.value, forActiveRow: propActiveRow })
          }
        >
          {SEAT_ROWS.map((row) => {
            const list = groupedByRow.get(row) ?? [];
            const freeCount = list.filter(
              (s) => s.state === 'free' && !selectedIds.has(s.id),
            ).length;
            return (
              <option key={row} value={row}>
                {formatLabel(labels.list.rowOption, { row, free: freeCount })}
              </option>
            );
          })}
        </select>
      </div>

      {rowSeats.length === 0 ? (
        <p className={shared.emptyBox}>{labels.list.emptyRow}</p>
      ) : (
        <div
          className={styles.chipsGrid}
          role="group"
          aria-label={formatLabel(labels.list.groupAria, { row: selectedRow })}
        >
          {rowSeats.map((seat) => {
            const isSelected = selectedIds.has(seat.id);
            const effectiveState: SeatState = isSelected ? 'mine' : seat.state;
            const isUnavailable = effectiveState === 'sold' || effectiveState === 'held' || effectiveState === 'waitlist_held';
            const classes = [styles.chip];
            if (effectiveState === 'held' || effectiveState === 'waitlist_held') classes.push(styles.chipHeld);
            if (effectiveState === 'sold') classes.push(styles.chipSold);
            if (seat.type === 'wheelchair') classes.push(styles.chipWheelchair);
            if (seat.type === 'companion') classes.push(styles.chipCompanion);
            const code = seatKey(seat.row, seat.number);

            return (
              <button
                key={code}
                type="button"
                className={classes.join(' ')}
                aria-label={`${code}, ${formatSeatAriaLabel({ ...seat, state: effectiveState }, standName, priceMinor, currency, locale, labels)}`}
                aria-pressed={isUnavailable ? undefined : isSelected}
                aria-disabled={isUnavailable ? 'true' : undefined}
                onClick={() => handleChipClick(seat)}
                onFocus={() => onActiveSeatChange?.(seat)}
              >
                <SeatChipIcon state={effectiveState} type={seat.type} />
                <span>{formatLabel(labels.list.chipShort, { seat: code })}</span>
              </button>
            );
          })}
        </div>
      )}

      <p role="alert" className={shownAlert ? shared.alertBox : shared.srOnly}>{shownAlert ?? ''}</p>
      <div role="status" aria-live="polite" aria-atomic="true" className={shared.srOnly}>{statusMessage}</div>
    </div>
  );
}
