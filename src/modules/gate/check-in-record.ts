import { sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import {
  findPriorAdmitted,
  findScanIdRow,
  insertCheckInRow,
  toTicketSummary,
  type LockedTicketRow,
} from './check-in-queries';
import { invalidReasonFor, isRepeatOfScan } from './check-in-replay';
import type { ParsedScanCode } from './parse-code';
import type { CheckInInvalidReason, CheckInOutcome } from './types';

async function recordInvalid(
  tdb: Db,
  ctx: {
    raceDayId: number;
    staffId: string;
    gate: string;
    ticketId: number | null;
    scanId: string | null;
    now: Date;
    reason: CheckInInvalidReason;
  },
): Promise<CheckInOutcome> {
  const inserted = await insertCheckInRow(tdb, {
    ticketId: ctx.ticketId,
    raceDayId: ctx.raceDayId,
    staffId: ctx.staffId,
    gate: ctx.gate,
    result: 'invalid',
    reason: ctx.reason,
    scanId: ctx.scanId,
    checkedInAt: ctx.now,
    ignoreScanConflict: ctx.scanId !== null,
  });
  if (!inserted && ctx.scanId !== null) {
    const existing = await findScanIdRow(tdb, ctx.scanId);
    if (existing && isRepeatOfScan(existing, ctx)) return { status: 'INVALID', reason: ctx.reason };
    await insertCheckInRow(tdb, {
      ticketId: ctx.ticketId,
      raceDayId: ctx.raceDayId,
      staffId: ctx.staffId,
      gate: ctx.gate,
      result: 'invalid',
      reason: ctx.reason,
      scanId: null,
      checkedInAt: ctx.now,
    });
  }
  return { status: 'INVALID', reason: ctx.reason };
}

async function insertScanRowSafely(
  tdb: Db,
  row: {
    ticketId: number;
    raceDayId: number;
    staffId: string;
    gate: string;
    result: 'admitted' | 'already_used' | 'wrong_day';
    reason: string;
    scanId: string | null;
    checkedInAt: Date;
  },
): Promise<boolean> {
  const inserted = await insertCheckInRow(tdb, {
    ...row,
    ignoreScanConflict: row.scanId !== null,
  });
  if (!inserted && row.scanId !== null) {
    await insertCheckInRow(tdb, { ...row, scanId: null });
    return false;
  }
  return true;
}

export async function evaluateAndRecord(
  tdb: Db,
  ctx: {
    raceDayId: number;
    staffId: string;
    gate: string;
    parsed: ParsedScanCode;
    ticket: LockedTicketRow | undefined;
    hasPendingTransfer: boolean;
    isOnResale: boolean;
    staffIsDemo: boolean;
    scanId: string | null;
    now: Date;
  },
): Promise<CheckInOutcome> {
  const reason = invalidReasonFor(
    ctx.parsed,
    ctx.ticket,
    ctx.hasPendingTransfer,
    ctx.isOnResale,
    ctx.staffIsDemo,
  );
  if (reason !== null || !ctx.ticket) {
    return recordInvalid(tdb, {
      ...ctx,
      ticketId: ctx.ticket ? Number(ctx.ticket.id) : null,
      reason: reason ?? 'TICKET_NOT_FOUND',
    });
  }
  const ticketId = Number(ctx.ticket.id);
  const summary = toTicketSummary(ctx.ticket);
  if (Number(ctx.ticket.race_day_id) !== ctx.raceDayId) {
    await insertScanRowSafely(tdb, {
      ticketId, raceDayId: ctx.raceDayId, staffId: ctx.staffId, gate: ctx.gate,
      result: 'wrong_day', reason: 'WRONG_DAY', scanId: ctx.scanId, checkedInAt: ctx.now,
    });
    return { status: 'WRONG_DAY', ticket: summary };
  }
  if (ctx.ticket.status === 'used') {
    const prior = await findPriorAdmitted(tdb, ticketId);
    await insertScanRowSafely(tdb, {
      ticketId, raceDayId: ctx.raceDayId, staffId: ctx.staffId, gate: ctx.gate,
      result: 'already_used', reason: 'ALREADY_USED', scanId: ctx.scanId, checkedInAt: ctx.now,
    });
    return {
      status: 'ALREADY_USED',
      ticket: summary,
      previousGate: prior?.gate ?? null,
      previousCheckedInAt: prior
        ? new Date(prior.checked_in_at)
        : ctx.ticket.used_at ? new Date(ctx.ticket.used_at) : null,
    };
  }
  await tdb.execute(sql`UPDATE tickets SET status = 'used', used_at = ${ctx.now} WHERE id = ${ticketId} AND status = 'valid'`);
  await insertScanRowSafely(tdb, {
    ticketId, raceDayId: ctx.raceDayId, staffId: ctx.staffId, gate: ctx.gate,
    result: 'admitted', reason: 'OK', scanId: ctx.scanId, checkedInAt: ctx.now,
  });
  return { status: 'ADMITTED', ticket: summary, gate: ctx.gate, checkedInAt: ctx.now, deduplicated: false };
}
