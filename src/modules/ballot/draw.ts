import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { resolveBallotMasterSecrets } from '@/env';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import { recordAudit } from '@/modules/admin';
import { getLimits } from '@/modules/booking';
import { checkDemoAdminAction } from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';
import { enqueue } from '@/modules/outbox';
import { computeBallotDraw } from './algorithm';
import { notifyGeneralSaleIfOpen } from './notify-general-sale';
import { decryptSeedSecret } from './seed-crypto';
import type {
  BallotDrawEntryOutput,
  DrawLotteryError,
  DrawLotteryOptions,
  DrawLotteryResult,
} from './types';

class DrawLotteryRollback extends Error {
  readonly payload: DrawLotteryError;
  constructor(payload: DrawLotteryError) {
    super('DRAW_LOTTERY_ROLLBACK');
    this.payload = payload;
  }
}

async function loadStandCapacities(
  tdb: Db,
  raceDayId: number,
  now: Date,
): Promise<Map<number, number>> {
  const rows = await queryRows<{ stand_id: number; cap: number }>(
    tdb,
    sql`
      SELECT
        rds.stand_id,
        count(s.id) FILTER (
          WHERE s.id IS NOT NULL
            AND NOT EXISTS (
              SELECT 1 FROM seat_claims sc
              WHERE sc.race_day_id = ${raceDayId}
                AND sc.seat_id = s.id
                AND (
                  sc.state IN ('sold', 'waitlist_held')
                  OR (sc.state = 'held' AND sc.expires_at > ${now.toISOString()}::timestamptz)
                )
            )
        )::int AS cap
      FROM race_day_stands rds
      LEFT JOIN seats s ON s.stand_id = rds.stand_id
      WHERE rds.race_day_id = ${raceDayId}
      GROUP BY rds.stand_id
      ORDER BY rds.stand_id
    `,
  );
  return new Map(rows.map((r) => [Number(r.stand_id), Number(r.cap)]));
}

async function persistDrawResults(
  tdb: Db,
  ctx: {
    lotteryId: number; raceDayId: number; claimEndsAt: Date; claimOpen: boolean; nowIso: string;
    results: readonly BallotDrawEntryOutput[];
    entryMeta: ReadonlyMap<number, { userId: string | null; standCode: string }>;
  },
) {
  let winnersCount = 0;
  let losersCount = 0;
  let expiredImmediatelyCount = 0;
  for (const res of ctx.results) {
    const meta = ctx.entryMeta.get(res.id)!;
    if (res.result === 'won') {
      const nextStatus = ctx.claimOpen ? 'won' : 'expired';
      if (ctx.claimOpen) winnersCount++;
      else expiredImmediatelyCount++;
      await tdb.execute(sql`
        UPDATE lottery_entries
        SET status = ${nextStatus}::lottery_entry_status, draw_rank = ${res.drawRank},
            claim_expires_at = ${ctx.claimEndsAt.toISOString()}::timestamptz, resolved_at = ${ctx.nowIso}::timestamptz
        WHERE id = ${res.id}
      `);
      if (meta.userId) {
        await enqueue(tdb, ctx.claimOpen
          ? {
              kind: 'ballot_won_mail', dedupeKey: `ballot_won_mail:${res.id}`,
              payload: { entryId: res.id, lotteryId: ctx.lotteryId, raceDayId: ctx.raceDayId, standCode: meta.standCode, quantity: res.quantity, claimExpiresAt: ctx.claimEndsAt.toISOString() },
            }
          : {
              kind: 'ballot_lost_mail', dedupeKey: `ballot_lost_mail:${res.id}`,
              payload: { entryId: res.id, lotteryId: ctx.lotteryId, raceDayId: ctx.raceDayId, standCode: meta.standCode, quantity: res.quantity, reason: 'sales_closed' },
            });
      }
    } else {
      losersCount++;
      await tdb.execute(sql`
        UPDATE lottery_entries
        SET status = 'lost'::lottery_entry_status, draw_rank = ${res.drawRank},
            claim_expires_at = NULL, resolved_at = ${ctx.nowIso}::timestamptz
        WHERE id = ${res.id}
      `);
      if (meta.userId) {
        await enqueue(tdb, {
          kind: 'ballot_lost_mail', dedupeKey: `ballot_lost_mail:${res.id}`,
          payload: { entryId: res.id, lotteryId: ctx.lotteryId, raceDayId: ctx.raceDayId, standCode: meta.standCode, quantity: res.quantity, reason: 'capacity' },
        });
      }
    }
  }
  return { winnersCount, losersCount, expiredImmediatelyCount };
}

async function lockDrawContext(
  tdb: Db,
  actor: Viewer | null,
  raceDayId: number,
  lotteryId: number,
  isSystem: boolean,
) {
  // Canonical lock order: race_days (1) -> lotteries (3) -> users (5, if admin) -> lottery_entries (15)
  const day = (await queryRows<{ id: number; status: string; first_race_at: Date | string }>(
    tdb, sql`SELECT id, status, first_race_at FROM race_days WHERE id = ${raceDayId} FOR UPDATE`,
  ))[0];
  const lottery = (await queryRows<{
    id: number; race_day_id: number; status: string; registration_closes_at: Date | string;
    claim_window_hours: number; seed_commitment: string; seed_secret_ciphertext: string; is_demo: boolean;
  }>(tdb, sql`SELECT id, race_day_id, status, registration_closes_at, claim_window_hours, seed_commitment, seed_secret_ciphertext, is_demo FROM lotteries WHERE id = ${lotteryId} FOR UPDATE`))[0];
  let actorId = 'system:jobs';
  if (!isSystem) {
    const auth = await lockAndVerifyActor(tdb, actor, 'admin');
    if (!auth.ok) throw new DrawLotteryRollback(auth.error);
    if (!lottery) throw new DrawLotteryRollback('NOT_FOUND');
    const [realEntry] = await queryRows<{ c: number }>(
      tdb, sql`SELECT count(*)::int AS c FROM lottery_entries WHERE lottery_id = ${lotteryId} AND is_demo = false AND status = 'submitted'`,
    );
    const targetIsDemo = Boolean(lottery.is_demo) && Number(realEntry?.c ?? 0) === 0;
    if (checkDemoAdminAction(auth.value, 'drawLotteryAction', { targetIsDemo }) !== 'ALLOW') {
      throw new DrawLotteryRollback('DEMO_READ_ONLY');
    }
    actorId = auth.value.id;
  }
  if (!day || !lottery) throw new DrawLotteryRollback('NOT_FOUND');
  if (lottery.status === 'cancelled') throw new DrawLotteryRollback('CANCELLED');
  if (lottery.status === 'claim_window' || lottery.status === 'completed') throw new DrawLotteryRollback('ALREADY_DRAWN');
  const entryRows = await queryRows<{ id: number; stand_id: number; stand_code: string; user_id: string | null; quantity: number; created_at: Date | string }>(
    tdb,
    sql`
      SELECT le.id, le.stand_id, st.code AS stand_code, le.user_id, le.quantity, le.created_at
      FROM lottery_entries le JOIN stands st ON st.id = le.stand_id
      WHERE le.lottery_id = ${lotteryId} AND le.status = 'submitted'
      ORDER BY le.id FOR UPDATE OF le
    `,
  );
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  if (now.getTime() < new Date(lottery.registration_closes_at).getTime()) {
    throw new DrawLotteryRollback('REGISTRATION_STILL_OPEN');
  }
  return { day, lottery, entryRows, now, actorId };
}

async function runDrawLotteryTx(
  tdb: Db, actor: Viewer | null, raceDayId: number, lotteryId: number, opts?: DrawLotteryOptions,
): Promise<DrawLotteryResult> {
  const isSystem = opts?.systemActor === 'system:jobs';
  const { day, lottery, entryRows, now, actorId } = await lockDrawContext(tdb, actor, raceDayId, lotteryId, isSystem);
  let seedSecret: string;
  try {
    seedSecret = decryptSeedSecret(
      opts?.masterSecrets ?? resolveBallotMasterSecrets(),
      Number(lottery.race_day_id), lottery.seed_commitment, lottery.seed_secret_ciphertext,
    );
  } catch {
    throw new DrawLotteryRollback('SEED_DECRYPT_FAILED');
  }
  const standCapacities = await loadStandCapacities(tdb, Number(lottery.race_day_id), now);
  const capsJson: Record<string, number> = Object.fromEntries([...standCapacities.entries()].map(([k, v]) => [String(k), v]));
  const draw = computeBallotDraw({
    lotteryId, seedSecret, standCapacities,
    entries: entryRows.map((e) => ({ id: Number(e.id), standId: Number(e.stand_id), quantity: Number(e.quantity), createdAtMs: new Date(e.created_at).getTime() })),
  });
  const limits = await getLimits(tdb);
  const claimEndsAt = new Date(Math.min(now.getTime() + Number(lottery.claim_window_hours) * 3_600_000, new Date(day.first_race_at).getTime() - limits.salesCloseMinutes * 60_000));
  const claimOpen = day.status === 'on_sale' && claimEndsAt.getTime() > now.getTime();
  const entryMeta = new Map(entryRows.map((e) => [Number(e.id), { userId: e.user_id, standCode: e.stand_code }]));
  const counts = await persistDrawResults(tdb, { lotteryId, raceDayId: Number(lottery.race_day_id), claimEndsAt, claimOpen, nowIso: now.toISOString(), results: draw.results, entryMeta });
  const finalStatus: 'claim_window' | 'completed' = claimOpen && counts.winnersCount > 0 ? 'claim_window' : 'completed';
  await tdb.execute(sql`
    UPDATE lotteries SET status = ${finalStatus}::lottery_status, claim_ends_at = ${claimEndsAt.toISOString()}::timestamptz,
      seed_revealed = ${seedSecret}, entries_digest = ${draw.entriesDigest}, stand_capacities = ${JSON.stringify(capsJson)}::jsonb,
      drawn_at = ${now.toISOString()}::timestamptz, drawn_by_actor_id = ${actorId}
    WHERE id = ${lotteryId}
  `);
  await recordAudit(tdb, {
    actorId: isSystem ? null : actorId, action: 'lottery.draw', entity: 'lottery', entityId: String(lotteryId),
    before: { status: lottery.status },
    after: { status: finalStatus, entriesDigest: draw.entriesDigest, winnerCount: counts.winnersCount, loserCount: counts.losersCount, expiredImmediatelyCount: counts.expiredImmediatelyCount },
  });
  if (finalStatus === 'completed' && claimOpen) {
    await notifyGeneralSaleIfOpen(
      tdb, day, Number(lottery.race_day_id), lotteryId, Boolean(lottery.is_demo), now, opts?.onGeneralSaleOpened,
    );
  }
  return { lotteryId, status: finalStatus, entriesCount: entryRows.length, ...counts, claimEndsAt, entriesDigest: draw.entriesDigest };
}

export async function drawLottery(
  db: Db, actor: Viewer | null, lotteryId: number, opts?: DrawLotteryOptions,
): Promise<Result<DrawLotteryResult, DrawLotteryError>> {
  const isSystem = opts?.systemActor === 'system:jobs';
  if (!isSystem) {
    const preAuth = await requireActor(db, actor, 'admin');
    if (!preAuth.ok) return preAuth;
  }
  if (!isPgId(lotteryId)) return { ok: false, error: 'NOT_FOUND' };
  const ref = (await queryRows<{ race_day_id: number }>(db, sql`SELECT race_day_id FROM lotteries WHERE id = ${lotteryId}`))[0];
  if (!ref) return { ok: false, error: 'NOT_FOUND' };
  try {
    const value = await db.transaction((tx) => runDrawLotteryTx(tx as unknown as Db, actor, Number(ref.race_day_id), lotteryId, opts));
    return { ok: true, value };
  } catch (err) {
    if (err instanceof DrawLotteryRollback) return { ok: false, error: err.payload };
    throw err;
  }
}
