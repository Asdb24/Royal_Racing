import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { resolveBallotMasterSecrets } from '@/env';
import { enqueueAdvanceWaitlistForBallotClose } from '@/modules/booking';
import { enqueue, sanitizeErrorMessage } from '@/modules/outbox';
import { drawLottery } from './draw';
import { notifyGeneralSaleIfOpen } from './notify-general-sale';
import type { OnGeneralSaleOpenedHook } from './types';

async function openOneScheduledLotteryTx(tdb: Db, lotteryId: number, raceDayId: number): Promise<boolean> {
  const day = (await queryRows<{ status: string }>(tdb, sql`SELECT status FROM race_days WHERE id = ${raceDayId} FOR SHARE`))[0];
  const lottery = (await queryRows<{
    id: number; status: string; registration_opens_at: Date | string; registration_closes_at: Date | string;
  }>(tdb, sql`SELECT id, status, registration_opens_at, registration_closes_at FROM lotteries WHERE id = ${lotteryId} FOR UPDATE`))[0];
  if (!lottery || lottery.status !== 'scheduled') return false;
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  if (day?.status !== 'on_sale') {
    console.warn(`openScheduledLotteries skipped lotteryId=${lotteryId} because race day status=${day?.status ?? 'missing'}`);
    return false;
  }
  const opensMs = new Date(lottery.registration_opens_at).getTime();
  const closesMs = new Date(lottery.registration_closes_at).getTime();
  if (now.getTime() < opensMs || now.getTime() >= closesMs) return false;
  await tdb.execute(sql`UPDATE lotteries SET status = 'open'::lottery_status WHERE id = ${lotteryId}`);
  return true;
}

export async function openScheduledLotteries(db: Db, limit = 50): Promise<number> {
  const candidates = await queryRows<{ id: number; race_day_id: number }>(
    db, sql`SELECT id, race_day_id FROM lotteries WHERE status = 'scheduled' AND registration_opens_at <= clock_timestamp() ORDER BY id LIMIT ${limit}`,
  );
  let opened = 0;
  for (const row of candidates) {
    try {
      if (await db.transaction((tx) => openOneScheduledLotteryTx(tx as unknown as Db, Number(row.id), Number(row.race_day_id)))) opened++;
    } catch (err) {
      console.error(`openScheduledLotteries failed lotteryId=${row.id}:`, sanitizeErrorMessage(err));
    }
  }
  return opened;
}

export async function drawDueLotteries(
  db: Db,
  masterSecrets: readonly string[] = resolveBallotMasterSecrets(),
  limit = 20,
  opts?: { onGeneralSaleOpened?: OnGeneralSaleOpenedHook },
): Promise<number> {
  const candidates = await queryRows<{ id: number }>(
    db, sql`SELECT id FROM lotteries WHERE status IN ('scheduled', 'open') AND registration_closes_at <= clock_timestamp() ORDER BY id LIMIT ${limit}`,
  );
  let drawn = 0;
  for (const row of candidates) {
    const id = Number(row.id);
    try {
      const res = await drawLottery(db, null, id, {
        masterSecrets,
        systemActor: 'system:jobs',
        onGeneralSaleOpened: opts?.onGeneralSaleOpened,
      });
      if (res.ok) drawn++;
      else if (res.error === 'SEED_DECRYPT_FAILED') {
        console.error(`drawDueLotteries failed lotteryId=${id}:`, sanitizeErrorMessage(res.error, masterSecrets));
      }
    } catch (err) {
      console.error(`drawDueLotteries failed lotteryId=${id}:`, sanitizeErrorMessage(err, masterSecrets));
    }
  }
  return drawn;
}

async function finalizeOneExpiredLotteryTx(
  tdb: Db, lotteryId: number, raceDayId: number, onGeneralSaleOpened?: OnGeneralSaleOpenedHook,
): Promise<boolean> {
  const day = (await queryRows<{ status: string; first_race_at: Date | string }>(tdb, sql`SELECT status, first_race_at FROM race_days WHERE id = ${raceDayId} FOR UPDATE`))[0];
  const lottery = (await queryRows<{ id: number; status: string; claim_window_hours: number; claim_ends_at: Date | string | null; is_demo: boolean }>(
    tdb, sql`SELECT id, status, claim_window_hours, claim_ends_at, is_demo FROM lotteries WHERE id = ${lotteryId} FOR UPDATE`,
  ))[0];
  if (!lottery || lottery.status !== 'claim_window' || !lottery.claim_ends_at) return false;
  const wonEntries = await queryRows<{ id: number; stand_code: string; user_id: string | null; quantity: number }>(
    tdb, sql`SELECT le.id, st.code AS stand_code, le.user_id, le.quantity FROM lottery_entries le JOIN stands st ON st.id = le.stand_id WHERE le.lottery_id = ${lotteryId} AND le.status = 'won' ORDER BY le.id FOR UPDATE OF le`,
  );
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  if (new Date(lottery.claim_ends_at).getTime() > now.getTime()) return false;
  const nowIso = now.toISOString();
  for (const entry of wonEntries) {
    const entryId = Number(entry.id);
    await tdb.execute(sql`UPDATE lottery_entries SET status = 'expired'::lottery_entry_status, resolved_at = ${nowIso}::timestamptz WHERE id = ${entryId}`);
    if (entry.user_id) {
      await enqueue(tdb, {
        kind: 'ballot_expired_mail', dedupeKey: `ballot_expired_mail:${entryId}`,
        payload: { entryId, lotteryId, raceDayId, standCode: entry.stand_code, quantity: Number(entry.quantity), hours: Number(lottery.claim_window_hours) },
      });
    }
  }
  await tdb.execute(sql`UPDATE lotteries SET status = 'completed'::lottery_status WHERE id = ${lotteryId}`);
  await enqueueAdvanceWaitlistForBallotClose(tdb, raceDayId, { id: lotteryId, isDemo: Boolean(lottery.is_demo) });
  await notifyGeneralSaleIfOpen(tdb, day, raceDayId, lotteryId, Boolean(lottery.is_demo), now, onGeneralSaleOpened);
  return true;
}

export async function finalizeExpiredLotteries(
  db: Db, limit = 50, opts?: { onGeneralSaleOpened?: OnGeneralSaleOpenedHook },
): Promise<number> {
  const candidates = await queryRows<{ id: number; race_day_id: number }>(
    db, sql`SELECT id, race_day_id FROM lotteries WHERE status = 'claim_window' AND claim_ends_at <= clock_timestamp() ORDER BY id LIMIT ${limit}`,
  );
  let finalized = 0;
  for (const row of candidates) {
    try {
      if (await db.transaction((tx) => finalizeOneExpiredLotteryTx(tx as unknown as Db, Number(row.id), Number(row.race_day_id), opts?.onGeneralSaleOpened))) finalized++;
    } catch (err) {
      console.error(`finalizeExpiredLotteries failed lotteryId=${row.id}:`, sanitizeErrorMessage(err));
    }
  }
  return finalized;
}
