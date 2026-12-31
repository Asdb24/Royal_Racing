import type { GateRateLimitOptions } from './rate-limit';

export type CheckInStatus = 'ADMITTED' | 'ALREADY_USED' | 'WRONG_DAY' | 'INVALID';

export type CheckInInvalidReason =
  | 'EMPTY_CODE'
  | 'INVALID_FORMAT'
  | 'INVALID_SIGNATURE'
  | 'TICKET_NOT_FOUND'
  | 'STALE_QR'
  | 'TICKET_CANCELLED'
  | 'TICKET_TRANSFER_PENDING'
  | 'TICKET_ON_RESALE'
  | 'DEMO_TICKET';

export type CheckInAuthError =
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'REAL_TICKET_FORBIDDEN'
  | 'GATE_NOT_OPEN'
  | 'RACE_DAY_NOT_FOUND'
  | 'INVALID_GATE'
  | 'RATE_LIMITED';

export type CheckInResult =
  | { ok: true; value: CheckInOutcome }
  | { ok: false; error: Exclude<CheckInAuthError, 'RATE_LIMITED'> }
  | { ok: false; error: 'RATE_LIMITED'; retryAfterSeconds: number };

export type CheckInTicketSummary = {
  code: string;
  raceDayId: number;
  raceDaySlug: string;
  onDate: string;
  venueNameEn: string;
  venueNameJa: string | null;
  standCode: 'bend' | 'main' | 'finish' | 'standing';
  standKind: 'reserved' | 'general';
  row: string;
  number: number;
  seatLabel: string | null;
};

export type CheckInOutcome =
  | {
      status: 'ADMITTED';
      ticket: CheckInTicketSummary;
      gate: string;
      checkedInAt: Date;
      deduplicated: boolean;
    }
  | {
      status: 'ALREADY_USED';
      ticket: CheckInTicketSummary;
      previousGate: string | null;
      previousCheckedInAt: Date | null;
    }
  | {
      status: 'WRONG_DAY';
      ticket: CheckInTicketSummary;
    }
  | {
      status: 'INVALID';
      reason: CheckInInvalidReason;
    };

export type CheckInInput = {
  code: string;
  raceDayId: number;
  gate: string;
  staffId: string;
  scanId?: string;
  ticketSecret?: string;
  rateLimit?: GateRateLimitOptions;
};

export type OpenGateRaceDay = {
  id: number;
  slug: string;
  onDate: string;
  status: 'on_sale' | 'closed';
  venueNameEn: string;
  venueNameJa: string | null;
  venueTimezone: string;
  admittedCount: number;
  totalTicketsCount: number;
};

export type GateDayStats = {
  id: number;
  slug: string;
  onDate: string;
  status: 'on_sale' | 'closed';
  gateOpen: boolean;
  venueNameEn: string;
  venueNameJa: string | null;
  venueTimezone: string;
  admittedCount: number;
  totalTicketsCount: number;
};
