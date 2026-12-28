import type { Db } from '@/db/client';
import {
  findPriorAdmitted,
  toTicketSummary,
  type CheckInScanRow,
  type LockedTicketRow,
  type StaffRow,
} from './check-in-queries';
import type { CheckInAuthError, CheckInInvalidReason, CheckInOutcome } from './types';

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

export function checkStaff(row: StaffRow | undefined): CheckInAuthError | null {
  if (!row) return 'UNAUTHENTICATED';
  if (!row.email_verified || (row.role !== 'gate' && row.role !== 'admin')) {
    return 'FORBIDDEN';
  }
  return null;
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
