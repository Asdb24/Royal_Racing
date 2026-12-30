'use client';

import { useCallback, useState } from 'react';
import { BLOCK_RANGES, seatKey } from './geometry';
import { formatLabel, type SeatLabels } from './labels';
import type { SeatBlock, SeatItem } from './types';

function computeToggleStatus(
  seat: SeatItem,
  isSelected: boolean,
  currentSize: number,
  maxSeats: number,
  labels: SeatLabels,
): string {
  const nextCount = isSelected ? currentSize - 1 : currentSize + 1;
  const tpl = isSelected ? labels.map.removedAnnounce : labels.map.selectedAnnounce;
  return formatLabel(tpl, {
    seat: seatKey(seat.row, seat.number),
    count: nextCount,
    max: maxSeats,
  });
}

export function useSeatToggle(
  selectedIds: ReadonlySet<number | string>,
  maxSeats: number,
  labels: SeatLabels,
  onToggleSeat: (seat: SeatItem) => void,
  onLimitReached?: (maxSeats: number) => void,
) {
  const [statusMessage, setStatusMessage] = useState('');
  const [limitAttempted, setLimitAttempted] = useState(false);

  const attemptToggle = useCallback(
    (seat: SeatItem) => {
      const isSelected = selectedIds.has(seat.id);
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
      setStatusMessage(computeToggleStatus(seat, isSelected, selectedIds.size, maxSeats, labels));
      onToggleSeat(seat);
    },
    [selectedIds, maxSeats, labels, onToggleSeat, onLimitReached],
  );

  const announceBlock = useCallback(
    (block: SeatBlock) => {
      const range = BLOCK_RANGES.find((item) => item.block === block);
      if (range) {
        setStatusMessage(
          formatLabel(labels.map.blockChangedAnnounce, { start: range.start, end: range.end }),
        );
      }
    },
    [labels],
  );

  return { statusMessage, limitAttempted, attemptToggle, announceBlock };
}
