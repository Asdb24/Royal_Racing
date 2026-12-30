import { isPgId } from '@/db/int4';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { env } from '@/env';
import type { Result } from '@/modules/identity';
import {
  findScanIdRow,
  lockActiveResaleForShare,
  lockAndLoadTicket,
  lockPendingTransfersForShare,
  lockRaceDays,
  lockUsers,
  lookupTicketRef,
  readStaffRow,
  type LockedTicketRow,
  type TicketRefRow,
} from './check-in-queries';
import { evaluateAndRecord } from './check-in-record';
import {
  checkStaff,
  invalidReasonFor,
  isRepeatOfScan,
  normalizeGate,
  normalizeScanId,
  replayStoredScan,
} from './check-in-replay';
import { parseScanCode, type ParsedScanCode } from './parse-code';
import { consumeGateCheckInQuota } from './rate-limit';
import type {
  CheckInAuthError,
  CheckInInput,
  CheckInOutcome,
} from './types';

class CheckInAuthRollback extends Error {
  readonly code: CheckInAuthError;
  constructor(code: CheckInAuthError) {
    super(code);
    this.code = code;
  }
}

async function resolveExistingScan(
  tdb: Db,
  params: { raceDayId: number; staffId: string; gate: string; scanId: string | null; parsed: ParsedScanCode },
  ticket: LockedTicketRow | undefined,
  flags: { hasPendingTransfer: boolean; isOnResale: boolean; staffIsDemo: boolean },
): Promise<{ replay?: CheckInOutcome; effectiveScanId: string | null }> {
  if (params.scanId === null) return { effectiveScanId: null };
  const existing = await findScanIdRow(tdb, params.scanId);
  if (!existing) return { effectiveScanId: params.scanId };
  const ticketId = ticket ? Number(ticket.id) : null;
  const reason = invalidReasonFor(params.parsed, ticket, flags.hasPendingTransfer, flags.isOnResale, flags.staffIsDemo);
  if (isRepeatOfScan(existing, { ...params, ticketId, reason })) {
    return { replay: await replayStoredScan(tdb, existing, ticket), effectiveScanId: params.scanId };
  }
  return { effectiveScanId: null };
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
  const staffIsDemo = Boolean(staff?.is_demo);

  const scanCheck = await resolveExistingScan(tdb, params, matchedTicket, { hasPendingTransfer, isOnResale, staffIsDemo });
  if (scanCheck.replay) return scanCheck.replay;

  return evaluateAndRecord(tdb, {
    raceDayId: params.raceDayId,
    staffId: params.staffId,
    gate: params.gate,
    parsed: params.parsed,
    ticket: matchedTicket,
    hasPendingTransfer,
    isOnResale,
    staffIsDemo,
    scanId: scanCheck.effectiveScanId,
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

  const allowed = await consumeGateCheckInQuota(db, input.staffId, input.rateLimit);
  if (!allowed) return { ok: false, error: 'RATE_LIMITED' };

  const gate = normalizeGate(input.gate);
  if (!gate) return { ok: false, error: 'INVALID_GATE' };
  if (!isPgId(input.raceDayId)) {
    return { ok: false, error: 'RACE_DAY_NOT_FOUND' };
  }

  const secret = input.ticketSecret ?? env().TICKET_SECRET;
  const parsed = parseScanCode(input.code, secret);
  const ref = parsed.ok ? await lookupTicketRef(db, parsed.code) : undefined;
  if (preStaff?.is_demo && ref && !ref.order_is_demo) {
    return { ok: false, error: 'FORBIDDEN' };
  }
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
