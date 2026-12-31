import { isPgId } from '@/db/int4';
import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { env } from '@/env';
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
  CheckInResult,
} from './types';

class CheckInAuthRollback extends Error {
  readonly code: Exclude<CheckInAuthError, 'RATE_LIMITED'>;
  constructor(code: Exclude<CheckInAuthError, 'RATE_LIMITED'>) {
    super(code);
    this.code = code;
  }
}

class NeedsQuotaSignal extends Error {
  constructor() {
    super('NEEDS_QUOTA');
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

async function loadAndCheckTicket(
  tdb: Db,
  staff: { is_demo?: boolean } | undefined,
  parsed: ParsedScanCode,
  ref: TicketRefRow | undefined,
): Promise<{ matchedTicket: LockedTicketRow | undefined; hasPendingTransfer: boolean; isOnResale: boolean; now: Date }> {
  const ticket = ref ? await lockAndLoadTicket(tdb, Number(ref.order_id), Number(ref.ticket_id)) : undefined;
  if (staff?.is_demo && ticket && !ticket.order_is_demo) throw new CheckInAuthRollback('REAL_TICKET_FORBIDDEN');
  const matchedTicket = ticket && parsed.ok && ticket.code === parsed.code ? ticket : undefined;
  const pendingRows = matchedTicket ? await lockPendingTransfersForShare(tdb, Number(matchedTicket.id)) : [];
  const isOnResale = matchedTicket ? await lockActiveResaleForShare(tdb, Number(matchedTicket.id)) : false;
  const [clockRow] = await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`);
  const now = new Date(clockRow!.now);
  const hasPendingTransfer = pendingRows.some((r) => new Date(r.expires_at).getTime() > now.getTime());
  return { matchedTicket, hasPendingTransfer, isOnResale, now };
}

async function runCheckInTx(
  tdb: Db,
  params: {
    raceDayId: number;
    staffId: string;
    gate: string;
    scanId: string | null;
    parsed: ParsedScanCode;
    ref: TicketRefRow | undefined;
    replayOnly?: boolean;
  },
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

  const { matchedTicket, hasPendingTransfer, isOnResale, now } = await loadAndCheckTicket(tdb, staff, params.parsed, params.ref);
  const staffIsDemo = Boolean(staff?.is_demo);

  const scanCheck = await resolveExistingScan(tdb, params, matchedTicket, { hasPendingTransfer, isOnResale, staffIsDemo });
  if (scanCheck.replay) return scanCheck.replay;
  if (params.replayOnly) throw new NeedsQuotaSignal();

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

/** Only a scan of a known ticket is answered again for free; trying unknown codes always counts. */
async function tryReplayBeforeQuota(
  db: Db,
  params: { raceDayId: number; staffId: string; gate: string; scanId: string; parsed: ParsedScanCode },
): Promise<{ result?: CheckInResult; ref?: TicketRefRow; refLoaded: boolean }> {
  const existing = await findScanIdRow(db, params.scanId);
  if (
    !existing ||
    existing.ticket_id === null ||
    existing.staff_id !== params.staffId ||
    Number(existing.race_day_id) !== params.raceDayId ||
    existing.gate !== params.gate
  ) {
    return { refLoaded: false };
  }
  const ref = params.parsed.ok ? await lookupTicketRef(db, params.parsed.code) : undefined;
  if (ref === undefined || Number(ref.ticket_id) !== Number(existing.ticket_id)) return { ref, refLoaded: true };
  try {
    const value = await db.transaction((tx) =>
      runCheckInTx(tx as unknown as Db, { ...params, ref, replayOnly: true }),
    );
    return { result: { ok: true, value }, ref, refLoaded: true };
  } catch (err) {
    if (err instanceof NeedsQuotaSignal) return { ref, refLoaded: true };
    if (err instanceof CheckInAuthRollback) return { result: { ok: false, error: err.code }, ref, refLoaded: true };
    throw err;
  }
}

export async function checkIn(
  db: Db,
  input: CheckInInput,
): Promise<CheckInResult> {
  if (!input.staffId) return { ok: false, error: 'UNAUTHENTICATED' };
  const preStaff = await readStaffRow(db, input.staffId);
  const preErr = checkStaff(preStaff);
  if (preErr) return { ok: false, error: preErr };

  const gate = normalizeGate(input.gate);
  const scanId = normalizeScanId(input.scanId);
  const secret = input.ticketSecret ?? env().TICKET_SECRET;
  const parsed = parseScanCode(input.code, secret);

  let prefetchedRef: TicketRefRow | undefined;
  let refLoaded = false;
  if (scanId !== null && gate !== null && isPgId(input.raceDayId)) {
    const attempt = await tryReplayBeforeQuota(db, {
      raceDayId: input.raceDayId, staffId: input.staffId, gate, scanId, parsed,
    });
    if (attempt.result) return attempt.result;
    prefetchedRef = attempt.ref;
    refLoaded = attempt.refLoaded;
  }

  const quota = await consumeGateCheckInQuota(db, input.staffId, input.rateLimit);
  if (!quota.allowed) {
    return { ok: false, error: 'RATE_LIMITED', retryAfterSeconds: quota.retryAfterSeconds };
  }
  if (!gate) return { ok: false, error: 'INVALID_GATE' };
  if (!isPgId(input.raceDayId)) return { ok: false, error: 'RACE_DAY_NOT_FOUND' };

  const ref = refLoaded ? prefetchedRef : parsed.ok ? await lookupTicketRef(db, parsed.code) : undefined;
  try {
    const value = await db.transaction((tx) =>
      runCheckInTx(tx as unknown as Db, { raceDayId: input.raceDayId, staffId: input.staffId, gate, scanId, parsed, ref }),
    );
    return { ok: true, value };
  } catch (err) {
    if (err instanceof CheckInAuthRollback) return { ok: false, error: err.code };
    throw err;
  }
}
