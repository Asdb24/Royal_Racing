import type { Db } from '@/db/client';
import { isDemoAccountActive } from '@/lib/demo-active';
import {
  findPriorAdmitted,
  toTicketSummary,
  type CheckInScanRow,
  type LockedTicketRow,
  type StaffRow,
} from './check-in-queries';
import type { ParsedScanCode } from './parse-code';
import type { CheckInInvalidReason, CheckInOutcome } from './types';

const MAX_GATE_LEN = 64;
const MAX_SCAN_ID_LEN = 128;

export function normalizeGate(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_GATE_LEN) return null;
  return trimmed;
}

export function normalizeScanId(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_SCAN_ID_LEN) return null;
  return trimmed;
}

export function checkStaff(row: StaffRow | undefined): 'UNAUTHENTICATED' | 'FORBIDDEN' | null {
  if (!row) return 'UNAUTHENTICATED';
  if (!isDemoAccountActive({ isDemo: row.is_demo, demoExpiresAt: row.demo_expires_at }, row.db_now)) {
    return 'UNAUTHENTICATED';
  }
  if (!row.email_verified || (row.role !== 'gate' && row.role !== 'admin')) {
    return 'FORBIDDEN';
  }
  return null;
}

/** Why this code cannot be a ticket for anybody, or null when it names a ticket that still stands. */
export function invalidReasonFor(
  parsed: ParsedScanCode,
  ticket: LockedTicketRow | undefined,
  hasPendingTransfer = false,
  isOnResale = false,
  staffIsDemo = false,
): CheckInInvalidReason | null {
  if (!parsed.ok) return parsed.reason;
  if (!ticket) return 'TICKET_NOT_FOUND';
  if (!staffIsDemo && ticket.order_is_demo) return 'DEMO_TICKET';
  if (parsed.fromQr && parsed.qrVersion !== Number(ticket.qr_version)) return 'STALE_QR';
  if (ticket.status === 'cancelled') return 'TICKET_CANCELLED';
  if (hasPendingTransfer) return 'TICKET_TRANSFER_PENDING';
  if (isOnResale) return 'TICKET_ON_RESALE';
  return null;
}

/** A repeat is the same person sending the same code at the same gate again, after a lost answer. */
export function isRepeatOfScan(
  scan: CheckInScanRow,
  now: { staffId: string; raceDayId: number; gate: string; ticketId: number | null; reason: CheckInInvalidReason | null },
): boolean {
  const samePlace = scan.staff_id === now.staffId && Number(scan.race_day_id) === now.raceDayId && scan.gate === now.gate;
  const sameTicket = (scan.ticket_id === null ? null : Number(scan.ticket_id)) === now.ticketId;
  if (!samePlace || !sameTicket) return false;
  if (scan.result === 'invalid') return scan.reason === now.reason;
  // The ticket may have been cancelled since the first answer.
  return now.reason === null || now.reason === 'TICKET_CANCELLED';
}

export async function replayStoredScan(
  tdb: Db,
  scan: CheckInScanRow,
  ticket: LockedTicketRow | undefined,
): Promise<CheckInOutcome> {
  if (scan.result === 'admitted' && ticket) {
    return {
      status: 'ADMITTED',
      ticket: toTicketSummary(ticket),
      gate: scan.gate,
      checkedInAt: new Date(scan.checked_in_at),
      deduplicated: true,
    };
  }
  if (scan.result === 'already_used' && ticket) {
    const prior = await findPriorAdmitted(tdb, Number(ticket.id));
    return {
      status: 'ALREADY_USED',
      ticket: toTicketSummary(ticket),
      previousGate: prior?.gate ?? null,
      previousCheckedInAt: prior
        ? new Date(prior.checked_in_at)
        : ticket.used_at
          ? new Date(ticket.used_at)
          : null,
    };
  }
  if (scan.result === 'wrong_day' && ticket) {
    return { status: 'WRONG_DAY', ticket: toTicketSummary(ticket) };
  }
  return { status: 'INVALID', reason: scan.reason as CheckInInvalidReason };
}
