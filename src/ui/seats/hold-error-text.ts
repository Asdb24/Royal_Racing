import { DEFAULT_BOOKING_LIMITS } from '@/lib/booking-limits';
import { seatKey } from './geometry';
import { formatLabel, type FullSeatMessages } from './labels';
import type { SeatItem } from './types';

export function mapHoldErrorText(
  err: { code: string; seatIds?: number[]; limit?: number; have?: number },
  seats: readonly SeatItem[],
  labels: FullSeatMessages,
  defaultLimit = DEFAULT_BOOKING_LIMITS.ticketsPerDay,
): string {
  const b = labels.booking;
  switch (err.code) {
    case 'SEATS_TAKEN': {
      const names = (err.seatIds ?? [])
        .map((id) => {
          const found = seats.find((s) => Number(s.id) === id);
          return found ? seatKey(found.row, found.number) : `#${id}`;
        })
        .join(', ');
      return formatLabel(b.seatsTakenError, { seats: names || '—' });
    }
    case 'LIMIT_EXCEEDED':
      return formatLabel(b.limitExceededError, { limit: err.limit ?? defaultLimit, have: err.have ?? 0 });
    case 'COMPANION_NEEDS_WHEELCHAIR':
      return b.companionError;
    case 'SALES_CLOSED':
      return b.salesClosedError;
    case 'BALLOT_ONLY':
      return b.ballotOnlyError;
    case 'BALLOT_ENTRY_INVALID':
      return b.ballotEntryInvalidError;
    case 'BALLOT_WINDOW_EXPIRED':
      return b.ballotWindowExpiredError;
    case 'BALLOT_WRONG_STAND':
      return b.ballotWrongStandError;
    case 'BALLOT_QUANTITY_EXCEEDED':
      return b.ballotQuantityExceededError;
    case 'BALLOT_ALREADY_CLAIMED':
      return b.ballotAlreadyClaimedError;
    case 'WAITLIST_ACTIVE':
      return b.waitlistActiveError;
    case 'SOLD_OUT':
      return b.soldOutError;
    case 'TOO_MANY_REQUESTS':
      return b.tooManyRequestsError;
    case 'EMAIL_NOT_VERIFIED':
      return b.verifyNotice;
    case 'INVALID_SELECTION':
      return b.invalidSelectionError;
    default:
      return b.unknownError;
  }
}
