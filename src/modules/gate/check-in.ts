import { isPgId } from '@/db/int4';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { env } from '@/env';
import type { Result } from '@/modules/identity';
import {
  findPriorAdmitted,
  findScanIdRow,
  insertCheckInRow,
  lockAndLoadTicket,
  lockActiveResaleForShare,
  lockPendingTransfersForShare,
  lockRaceDays,
  lockUsers,
  lookupTicketRef,
  readStaffRow,
  toTicketSummary,
  type LockedTicketRow,
  type TicketRefRow,
} from './check-in-queries';
import {
  checkStaff,
  invalidReasonFor,
  isRepeatOfScan,
  normalizeGate,
  normalizeScanId,
  replayStoredScan,
} from './check-in-replay';
import { parseScanCode, type ParsedScanCode } from './parse-code';
import type {
  CheckInAuthError,
  CheckInInput,
  CheckInInvalidReason,
  CheckInOutcome,
} from './types';

class CheckInAuthRollback extends Error {
  readonly code: CheckInAuthError;
  constructor(code: CheckInAuthError) {
    super(code);
    this.code = code;
  }
}

async function recordInvalid(
  tdb: Db,
  ctx: { raceDayId: number; staffId: string; gate: string; ticketId: number | null; scanId: string | null; now: Date; reason: CheckInInvalidReason },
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

async function evaluateAndRecord(
  tdb: Db,
  ctx: {
    raceDayId: number;
    staffId: string;
    gate: string;
    parsed: ParsedScanCode;
    ticket: LockedTicketRow | undefined;
    hasPendingTransfer: boolean;
    isOnResale: boolean;
    scanId: string | null;
    now: Date;
  },
): Promise<CheckInOutcome> {
  const reason = invalidReasonFor(ctx.parsed, ctx.ticket, ctx.hasPendingTransfer, ctx.isOnResale);
  if (reason !== null || !ctx.ticket) {
    return recordInvalid(tdb, { ...ctx, ticketId: ctx.ticket ? Number(ctx.ticket.id) : null, reason: reason ?? 'TICKET_NOT_FOUND' });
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

async function runCheckInTx(
  tdb: Db,
  params: { raceDayId: number; staffId: string; gate: string; scanId: string | null; parsed: ParsedScanCode; ref: TicketRefRow | undefined },
): Promise<CheckInOutcome> {
  // Canonical lock order: 1. race_days (asc id) -> 5. users (asc id) -> 6. orders -> 11. tickets -> 12. ticket_transfers
  const dayIds = params.ref ? [params.raceDayId, Number(params.ref.race_day_id)] : [params.raceDayId];
  const dayMap = await lockRaceDays(tdb, dayIds);

  const userIds = [params.staffId, params.ref?.user_id, params.ref?.holder_id].filter(
    (id): id is string => Boolean(id),
  );
  const userMap = await lockUsers(tdb, userIds);

  const staff = userMap.get(params.staffId);
  const authErr = checkStaff(staff);
  if (authErr) throw new CheckInAuthRollback(authErr);

  const gateDay = dayMap.get(params.raceDayId);
  if (!gateDay) throw new CheckInAuthRollback('RACE_DAY_NOT_FOUND');
  if (!gateDay.gate_open || (gateDay.status !== 'on_sale' && gateDay.status !== 'closed')) {
    throw new CheckInAuthRollback('GATE_NOT_OPEN');
  }

  const ticket = params.ref
    ? await lockAndLoadTicket(tdb, Number(params.ref.order_id), Number(params.ref.ticket_id))
    : undefined;
  if (staff?.is_demo && ticket && !ticket.order_is_demo) {
    throw new CheckInAuthRollback('FORBIDDEN');
  }
  const matchedTicket =
    ticket && params.parsed.ok && ticket.code === params.parsed.code
      ? ticket
      : undefined;
  const pendingRows = matchedTicket
    ? await lockPendingTransfersForShare(tdb, Number(matchedTicket.id))
    : [];
  const isOnResale = matchedTicket
    ? await lockActiveResaleForShare(tdb, Number(matchedTicket.id))
    : false;

  const [clockRow] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  const now = new Date(clockRow!.now);
  const hasPendingTransfer = pendingRows.some((r) => new Date(r.expires_at).getTime() > now.getTime());

  let effectiveScanId = params.scanId;
  if (params.scanId !== null) {
    const existing = await findScanIdRow(tdb, params.scanId);
    if (existing) {
      const ticketId = matchedTicket ? Number(matchedTicket.id) : null;
      if (isRepeatOfScan(existing, { ...params, ticketId, reason: invalidReasonFor(params.parsed, matchedTicket, hasPendingTransfer, isOnResale) })) {
        return replayStoredScan(tdb, existing, matchedTicket);
      }
      effectiveScanId = null;
    }
  }

  return evaluateAndRecord(tdb, {
    raceDayId: params.raceDayId,
    staffId: params.staffId,
    gate: params.gate,
    parsed: params.parsed,
    ticket: matchedTicket,
    hasPendingTransfer,
    isOnResale,
    scanId: effectiveScanId,
    now,
  });
}

export async function checkIn(
  db: Db,
  input: CheckInInput,
): Promise<Result<CheckInOutcome, CheckInAuthError>> {
  if (!input.staffId) return { ok: false, error: 'UNAUTHENTICATED' };
  const preStaff = await readStaffRow(db, input.staffId);
  const preErr = checkStaff(preStaff);
  if (preErr) return { ok: false, error: preErr };

  const gate = normalizeGate(input.gate);
  if (!gate) return { ok: false, error: 'INVALID_GATE' };
  if (!isPgId(input.raceDayId)) {
    return { ok: false, error: 'RACE_DAY_NOT_FOUND' };
  }

  const secret = input.ticketSecret ?? env().TICKET_SECRET;
  const parsed = parseScanCode(input.code, secret);
  const ref = parsed.ok ? await lookupTicketRef(db, parsed.code) : undefined;
  const scanId = normalizeScanId(input.scanId);

  try {
    const value = await db.transaction((tx) =>
      runCheckInTx(tx as unknown as Db, {
        raceDayId: input.raceDayId,
        staffId: input.staffId,
        gate,
        scanId,
        parsed,
        ref,
      }),
    );
    return { ok: true, value };
  } catch (err) {
    if (err instanceof CheckInAuthRollback) {
      return { ok: false, error: err.code };
    }
    throw err;
  }
}
