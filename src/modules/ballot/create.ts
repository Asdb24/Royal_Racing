import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { resolveBallotMasterSecrets } from '@/env';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import { recordAudit } from '@/modules/admin';
import { getLimits, getPhase7Limits, PHASE7_LIMIT_BOUNDS } from '@/modules/booking';
import { checkDemoAdminAction } from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';
import { generateSeedCommitment } from './seed-crypto';
import type {
  CreateLotteryError,
  CreateLotteryInput,
  CreateLotteryOptions,
  CreateLotteryResult,
} from './types';

class CreateLotteryRollback extends Error {
  readonly payload: CreateLotteryError;
  constructor(payload: CreateLotteryError) {
    super('CREATE_LOTTERY_ROLLBACK');
    this.payload = payload;
  }
}

async function hasExistingDayActivity(
  tdb: Db,
  raceDayId: number,
  actorIsDemo: boolean,
): Promise<boolean> {
  const query = actorIsDemo
    ? sql`
      SELECT (
        (SELECT count(*)::int FROM orders WHERE race_day_id = ${raceDayId})
        + (SELECT count(*)::int FROM order_items WHERE race_day_id = ${raceDayId})
        + (SELECT count(*)::int FROM tickets WHERE race_day_id = ${raceDayId})
        + (SELECT count(*)::int FROM seat_claims WHERE race_day_id = ${raceDayId})
        + (SELECT count(*)::int FROM waitlist_entries WHERE race_day_id = ${raceDayId} AND status IN ('waiting', 'offered'))
      ) AS c
    `
    : sql`
      SELECT (
        (SELECT count(*)::int FROM orders WHERE race_day_id = ${raceDayId} AND is_demo = false)
        + (SELECT count(*)::int FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.race_day_id = ${raceDayId} AND o.is_demo = false)
        + (SELECT count(*)::int FROM tickets t JOIN orders o ON o.id = t.order_id WHERE t.race_day_id = ${raceDayId} AND o.is_demo = false)
        + (SELECT count(*)::int FROM seat_claims sc LEFT JOIN orders o ON o.id = sc.order_id LEFT JOIN users u ON u.id = sc.user_id WHERE sc.race_day_id = ${raceDayId} AND COALESCE(o.is_demo, u.is_demo, false) = false)
        + (SELECT count(*)::int FROM waitlist_entries WHERE race_day_id = ${raceDayId} AND is_demo = false AND status IN ('waiting', 'offered'))
      ) AS c
    `;
  const [row] = await queryRows<{ c: number }>(tdb, query);
  return Number(row?.c ?? 0) > 0;
}

async function lockActivePackagesForDay(
  tdb: Db,
  raceDayId: number,
): Promise<Array<{ id: number; is_demo: boolean }>> {
  const rows = await queryRows<{ id: number; is_demo: boolean }>(
    tdb,
    sql`
      SELECT p.id, p.is_demo
      FROM package_race_days prd
      JOIN packages p ON p.id = prd.package_id
      WHERE prd.race_day_id = ${raceDayId}
        AND p.status = 'on_sale'
      ORDER BY p.id ASC
      FOR SHARE OF p
    `,
  );
  return rows.map((r) => ({ id: Number(r.id), is_demo: Boolean(r.is_demo) }));
}

async function validateCreatePreconditions(
  tdb: Db,
  actor: Viewer | null,
  input: CreateLotteryInput,
  opts?: CreateLotteryOptions,
) {
  // Canonical lock order: race_days (1) -> packages (2) -> lotteries (3) -> users (5)
  const day = (
    await queryRows<{ id: number; status: string; first_race_at: Date | string }>(
      tdb,
      sql`SELECT id, status, first_race_at FROM race_days WHERE id = ${input.raceDayId} FOR UPDATE`,
    )
  )[0];
  const activePackages = await lockActivePackagesForDay(tdb, input.raceDayId);
  const customActivePackage = opts?.hasActivePackage
    ? await opts.hasActivePackage(tdb, input.raceDayId)
    : false;
  const existing = (
    await queryRows<{ id: number }>(
      tdb,
      sql`SELECT id FROM lotteries WHERE race_day_id = ${input.raceDayId} FOR SHARE`,
    )
  )[0];
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new CreateLotteryRollback(auth.error);
  if (checkDemoAdminAction(auth.value, 'createLotteryAction') !== 'ALLOW') {
    throw new CreateLotteryRollback('DEMO_READ_ONLY');
  }
  if (!day) throw new CreateLotteryRollback('NOT_FOUND');
  if (day.status !== 'on_sale') throw new CreateLotteryRollback('INVALID_STATUS');
  if (existing) throw new CreateLotteryRollback('LOTTERY_ALREADY_EXISTS');
  const [priceCount] = await queryRows<{ c: number }>(
    tdb,
    sql`SELECT count(*)::int AS c FROM race_day_stands WHERE race_day_id = ${input.raceDayId}`,
  );
  if (Number(priceCount?.c ?? 0) === 0) throw new CreateLotteryRollback('NO_PRICES');
  const actorIsDemo = auth.value.isDemo === true;
  if (await hasExistingDayActivity(tdb, input.raceDayId, actorIsDemo)) {
    throw new CreateLotteryRollback('HAS_EXISTING_ORDERS');
  }
  if (activePackages.some((p) => actorIsDemo || !p.is_demo) || customActivePackage) {
    throw new CreateLotteryRollback('IN_ACTIVE_PACKAGE');
  }
  return { day, actor: auth.value };
}

function validateWindow(
  input: CreateLotteryInput,
  firstRaceAt: Date,
  salesCloseMinutes: number,
  now: Date,
  claimWindowHours: number,
): 'scheduled' | 'open' {
  const opensMs = input.registrationOpensAt.getTime();
  const closesMs = input.registrationClosesAt.getTime();
  const cutoffMs = firstRaceAt.getTime() - salesCloseMinutes * 60_000;
  const { min, max } = PHASE7_LIMIT_BOUNDS.ballotClaimHours;
  if (
    !Number.isFinite(opensMs) || !Number.isFinite(closesMs) ||
    !Number.isInteger(claimWindowHours) || claimWindowHours < min || claimWindowHours > max ||
    closesMs <= opensMs || closesMs <= now.getTime() || closesMs >= cutoffMs
  ) {
    throw new CreateLotteryRollback('INVALID_WINDOW');
  }
  return opensMs <= now.getTime() ? 'open' : 'scheduled';
}

async function runCreateLotteryTx(
  tdb: Db,
  actor: Viewer | null,
  input: CreateLotteryInput,
  opts?: CreateLotteryOptions,
): Promise<CreateLotteryResult> {
  const { day, actor: verified } = await validateCreatePreconditions(tdb, actor, input, opts);
  const now = new Date((await queryRows<{ now: Date | string }>(tdb, sql`SELECT clock_timestamp() AS now`))[0]!.now);
  const limits = await getLimits(tdb);
  const p7 = await getPhase7Limits(tdb);
  const claimWindowHours = input.claimWindowHours ?? p7.ballotClaimHours;
  const status = validateWindow(input, new Date(day.first_race_at), limits.salesCloseMinutes, now, claimWindowHours);
  const masterSecret = opts?.masterSecret ?? resolveBallotMasterSecrets()[0]!;
  const { seedCommitment, seedSecretCiphertext } = generateSeedCommitment(masterSecret, input.raceDayId);

  const [created] = await queryRows<{ id: number }>(
    tdb,
    sql`
      INSERT INTO lotteries (
        race_day_id, status, registration_opens_at, registration_closes_at,
        claim_window_hours, seed_commitment, seed_secret_ciphertext, is_demo
      ) VALUES (
        ${input.raceDayId}, ${status}::lottery_status, ${input.registrationOpensAt.toISOString()}::timestamptz,
        ${input.registrationClosesAt.toISOString()}::timestamptz, ${claimWindowHours},
        ${seedCommitment}, ${seedSecretCiphertext}, ${verified.isDemo === true}
      ) RETURNING id
    `,
  );
  const lotteryId = Number(created!.id);
  await recordAudit(tdb, {
    actorId: verified.id,
    action: 'lottery.create',
    entity: 'lottery',
    entityId: String(lotteryId),
    before: null,
    after: { raceDayId: input.raceDayId, status, claimWindowHours, seedCommitment },
  });
  return { lotteryId, status, seedCommitment };
}

export async function createLottery(
  db: Db,
  actor: Viewer | null,
  input: CreateLotteryInput,
  opts?: CreateLotteryOptions,
): Promise<Result<CreateLotteryResult, CreateLotteryError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;
  if (checkDemoAdminAction(preAuth.value, 'createLotteryAction') !== 'ALLOW') {
    return { ok: false, error: 'DEMO_READ_ONLY' };
  }
  if (!isPgId(input.raceDayId)) return { ok: false, error: 'NOT_FOUND' };
  try {
    const value = await db.transaction((tx) => runCreateLotteryTx(tx as unknown as Db, actor, input, opts));
    return { ok: true, value };
  } catch (err) {
    if (err instanceof CreateLotteryRollback) return { ok: false, error: err.payload };
    throw err;
  }
}
