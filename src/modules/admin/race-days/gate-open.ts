import { isPgId } from '@/db/int4';
import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { raceDays } from '@/db/schema';
import { checkDemoAdminAction, hasRealRaceDayActivity } from '@/modules/demo';
import type { Result, Viewer } from '@/modules/identity';
import { lockAndVerifyActor, requireActor } from '@/modules/access';
import { recordAudit } from '../audit';
import type { GateOpenError, RaceDayStatus } from '../types';

class GateOpenRollbackError extends Error {
  readonly payload: GateOpenError;
  constructor(payload: GateOpenError) {
    super('Gate open rollback');
    this.payload = payload;
  }
}

export interface SetRaceDayGateOpenResult {
  id: number;
  gateOpen: boolean;
  version: number;
}

async function runSetGateOpenTx(
  tdb: Db,
  actor: Viewer | null,
  input: { raceDayId: number; gateOpen: boolean },
): Promise<SetRaceDayGateOpenResult> {
  // Lock order: race_days FOR UPDATE -> users FOR SHARE.
  const dayRows = await queryRows<{
    id: number;
    status: RaceDayStatus;
    gate_open: boolean;
    version: number;
  }>(
    tdb,
    sql`
      SELECT id, status, gate_open, version
      FROM race_days
      WHERE id = ${input.raceDayId}
      FOR UPDATE
    `,
  );

  // Verify admin BEFORE checking race day existence or status.
  const auth = await lockAndVerifyActor(tdb, actor, 'admin');
  if (!auth.ok) throw new GateOpenRollbackError(auth.error);

  const day = dayRows[0];
  if (!day) throw new GateOpenRollbackError('NOT_FOUND');
  if (auth.value.isDemo === true) {
    const targetIsDemo = !(await hasRealRaceDayActivity(tdb, Number(day.id)));
    if (checkDemoAdminAction(auth.value, 'toggleRaceDayGateAction', { targetIsDemo }) !== 'ALLOW') {
      throw new GateOpenRollbackError('DEMO_READ_ONLY');
    }
  }

  if (input.gateOpen && day.status !== 'on_sale' && day.status !== 'closed') {
    throw new GateOpenRollbackError('GATE_NOT_ALLOWED');
  }

  const prevOpen = Boolean(day.gate_open);
  const nextVersion = Number(day.version) + 1;
  await tdb
    .update(raceDays)
    .set({ gateOpen: input.gateOpen, version: nextVersion })
    .where(eq(raceDays.id, Number(day.id)));

  await recordAudit(tdb, {
    actorId: auth.value.id,
    action: 'race_day.gate_open',
    entity: 'race_day',
    entityId: String(day.id),
    before: { gateOpen: prevOpen },
    after: { gateOpen: input.gateOpen },
  });

  return { id: Number(day.id), gateOpen: input.gateOpen, version: nextVersion };
}

export async function setRaceDayGateOpen(
  db: Db,
  actor: Viewer | null,
  input: { raceDayId: number; gateOpen: boolean },
): Promise<Result<SetRaceDayGateOpenResult, GateOpenError>> {
  const preAuth = await requireActor(db, actor, 'admin');
  if (!preAuth.ok) return preAuth;

  if (!isPgId(input.raceDayId)) {
    return { ok: false, error: 'NOT_FOUND' };
  }

  try {
    const value = await db.transaction((tx) =>
      runSetGateOpenTx(tx as unknown as Db, actor, input),
    );
    return { ok: true, value };
  } catch (err) {
    if (err instanceof GateOpenRollbackError) {
      return { ok: false, error: err.payload };
    }
    throw err;
  }
}
