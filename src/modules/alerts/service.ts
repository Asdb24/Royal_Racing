import { sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import { isPgId } from '@/db/int4';
import { getPhase7Limits } from '@/modules/booking';
import type { Result } from '@/modules/identity';
import type {
  RaceAlertFlags,
  RaceAlertRow,
  RaceAlertTarget,
  RaceAlertView,
  SubscribeRaceAlertError,
  SubscribeRaceAlertInput,
  UpdateRaceAlertError,
  UpdateRaceAlertInput,
} from './types';

export { previewAlertByToken, unsubscribeByToken } from './unsubscribe';

function hasAnyFlag(flags: RaceAlertFlags): boolean {
  return flags.notifyOnSale || flags.notifyDateConfirmed || flags.notifyTimeChanged;
}

function mapAlertRow(r: {
  id: number; user_id: string; race_day_id: number | null; race_series_id: number | null;
  notify_on_sale: boolean; notify_date_confirmed: boolean; notify_time_changed: boolean;
  created_at: Date | string;
}): RaceAlertRow {
  return {
    id: Number(r.id), userId: r.user_id,
    raceDayId: r.race_day_id === null ? null : Number(r.race_day_id),
    raceSeriesId: r.race_series_id === null ? null : Number(r.race_series_id),
    notifyOnSale: Boolean(r.notify_on_sale), notifyDateConfirmed: Boolean(r.notify_date_confirmed),
    notifyTimeChanged: Boolean(r.notify_time_changed), createdAt: new Date(r.created_at),
  };
}

class AlertRollbackError<E extends string> extends Error {
  readonly code: E;
  constructor(code: E) {
    super(`Alert rollback: ${code}`);
    this.code = code;
  }
}

async function upsertAlertRowTx(
  tdb: Db,
  userId: string,
  target: RaceAlertTarget,
  flags: RaceAlertFlags,
): Promise<RaceAlertRow> {
  const existing = await queryRows<{ id: number }>(
    tdb,
    target.kind === 'race_day'
      ? sql`SELECT id FROM race_alerts WHERE user_id = ${userId} AND race_day_id = ${target.raceDayId} FOR UPDATE`
      : sql`SELECT id FROM race_alerts WHERE user_id = ${userId} AND race_series_id = ${target.raceSeriesId} FOR UPDATE`,
  );
  if (existing[0]) {
    const [updated] = await queryRows<Parameters<typeof mapAlertRow>[0]>(
      tdb,
      sql`
        UPDATE race_alerts
        SET notify_on_sale = ${flags.notifyOnSale}, notify_date_confirmed = ${flags.notifyDateConfirmed}, notify_time_changed = ${flags.notifyTimeChanged}
        WHERE id = ${Number(existing[0].id)}
        RETURNING id, user_id, race_day_id, race_series_id, notify_on_sale, notify_date_confirmed, notify_time_changed, created_at
      `,
    );
    return mapAlertRow(updated!);
  }
  const limits = await getPhase7Limits(tdb);
  const [cnt] = await queryRows<{ c: number }>(tdb, sql`SELECT count(*)::int AS c FROM race_alerts WHERE user_id = ${userId}`);
  if (Number(cnt?.c ?? 0) >= limits.maxAlertsPerUser) throw new AlertRollbackError('ALERT_LIMIT_EXCEEDED');
  const [inserted] = await queryRows<Parameters<typeof mapAlertRow>[0]>(
    tdb,
    sql`
      INSERT INTO race_alerts (user_id, race_day_id, race_series_id, notify_on_sale, notify_date_confirmed, notify_time_changed)
      VALUES (${userId}, ${target.kind === 'race_day' ? target.raceDayId : null}, ${target.kind === 'race_series' ? target.raceSeriesId : null}, ${flags.notifyOnSale}, ${flags.notifyDateConfirmed}, ${flags.notifyTimeChanged})
      RETURNING id, user_id, race_day_id, race_series_id, notify_on_sale, notify_date_confirmed, notify_time_changed, created_at
    `,
  );
  return mapAlertRow(inserted!);
}

async function runSubscribeTx(tdb: Db, input: SubscribeRaceAlertInput): Promise<RaceAlertRow> {
  const { target } = input;
  // Canonical lock order: 1. race_days (FOR SHARE) -> 5. users (FOR UPDATE) -> race_alerts
  const dayExists = target.kind === 'race_day'
    ? (await queryRows<{ id: number }>(tdb, sql`SELECT id FROM race_days WHERE id = ${target.raceDayId} FOR SHARE`)).length > 0
    : false;
  const [user] = await queryRows<{ id: string; email_verified: boolean }>(
    tdb, sql`SELECT id, email_verified FROM users WHERE id = ${input.userId} FOR UPDATE`,
  );
  // Check email verification BEFORE TARGET_NOT_FOUND so unverified users cannot probe draft race days.
  if (!user || !user.email_verified) throw new AlertRollbackError('EMAIL_NOT_VERIFIED');
  if (target.kind === 'race_day' && !dayExists) throw new AlertRollbackError('TARGET_NOT_FOUND');
  if (target.kind === 'race_series') {
    const s = await queryRows<{ id: number }>(tdb, sql`SELECT id FROM race_series WHERE id = ${target.raceSeriesId} LIMIT 1`);
    if (s.length === 0) throw new AlertRollbackError('TARGET_NOT_FOUND');
  }
  return upsertAlertRowTx(tdb, input.userId, target, input.flags);
}

export async function subscribeRaceAlert(
  db: Db,
  input: SubscribeRaceAlertInput,
): Promise<Result<RaceAlertRow, SubscribeRaceAlertError>> {
  if (!hasAnyFlag(input.flags)) return { ok: false, error: 'NO_FLAGS_ENABLED' };
  const target = input.target;
  if (target.kind === 'race_day' && !isPgId(target.raceDayId)) return { ok: false, error: 'TARGET_NOT_FOUND' };
  if (target.kind === 'race_series' && !isPgId(target.raceSeriesId)) return { ok: false, error: 'TARGET_NOT_FOUND' };
  try {
    return { ok: true, value: await db.transaction((tx) => runSubscribeTx(tx as unknown as Db, input)) };
  } catch (err) {
    if (err instanceof AlertRollbackError) return { ok: false, error: err.code as SubscribeRaceAlertError };
    throw err;
  }
}

export async function updateRaceAlert(
  db: Db,
  input: UpdateRaceAlertInput,
): Promise<Result<RaceAlertRow, UpdateRaceAlertError>> {
  if (!hasAnyFlag(input.flags)) return { ok: false, error: 'NO_FLAGS_ENABLED' };
  if (!isPgId(input.alertId)) return { ok: false, error: 'NOT_FOUND' };
  try {
    const row = await db.transaction(async (tx) => {
      const tdb = tx as unknown as Db;
      const [user] = await queryRows<{ id: string; email_verified: boolean }>(
        tdb, sql`SELECT id, email_verified FROM users WHERE id = ${input.userId} FOR UPDATE`,
      );
      if (!user || !user.email_verified) throw new AlertRollbackError('EMAIL_NOT_VERIFIED');
      const [updated] = await queryRows<Parameters<typeof mapAlertRow>[0]>(
        tdb,
        sql`
          UPDATE race_alerts
          SET notify_on_sale = ${input.flags.notifyOnSale}, notify_date_confirmed = ${input.flags.notifyDateConfirmed}, notify_time_changed = ${input.flags.notifyTimeChanged}
          WHERE id = ${input.alertId} AND user_id = ${input.userId}
          RETURNING id, user_id, race_day_id, race_series_id, notify_on_sale, notify_date_confirmed, notify_time_changed, created_at
        `,
      );
      if (!updated) throw new AlertRollbackError('NOT_FOUND');
      return mapAlertRow(updated);
    });
    return { ok: true, value: row };
  } catch (err) {
    if (err instanceof AlertRollbackError) return { ok: false, error: err.code as UpdateRaceAlertError };
    throw err;
  }
}

export async function deleteRaceAlert(
  db: Db,
  input: { userId: string; alertId: number },
): Promise<Result<void, 'NOT_FOUND'>> {
  if (!isPgId(input.alertId)) return { ok: false, error: 'NOT_FOUND' };
  const deleted = await db.transaction(async (tx) => {
    const tdb = tx as unknown as Db;
    await tdb.execute(sql`SELECT id FROM users WHERE id = ${input.userId} FOR SHARE`);
    const rows = await queryRows<{ id: number }>(
      tdb, sql`DELETE FROM race_alerts WHERE id = ${input.alertId} AND user_id = ${input.userId} RETURNING id`,
    );
    return rows.length > 0;
  });
  return deleted ? { ok: true, value: undefined } : { ok: false, error: 'NOT_FOUND' };
}

export async function listUserRaceAlerts(db: Db, userId: string): Promise<RaceAlertView[]> {
  const rows = await queryRows<Parameters<typeof mapAlertRow>[0] & {
    race_day_slug: string | null; on_date: string | null;
    venue_name_en: string | null; venue_name_ja: string | null;
    series_name_en: string | null; series_name_ja: string | null;
  }>(
    db,
    sql`
      SELECT ra.id, ra.user_id, ra.race_day_id, ra.race_series_id,
        ra.notify_on_sale, ra.notify_date_confirmed, ra.notify_time_changed, ra.created_at,
        rd.slug AS race_day_slug, rd.on_date::text AS on_date,
        v.name_en AS venue_name_en, v.name_ja AS venue_name_ja,
        rs.name_en AS series_name_en, rs.name_ja AS series_name_ja
      FROM race_alerts ra
      LEFT JOIN race_days rd ON rd.id = ra.race_day_id
      LEFT JOIN venues v ON v.id = rd.venue_id
      LEFT JOIN race_series rs ON rs.id = ra.race_series_id
      WHERE ra.user_id = ${userId}
      ORDER BY ra.created_at DESC, ra.id DESC
    `,
  );
  return rows.map((r) => ({
    ...mapAlertRow(r),
    targetKind: r.race_day_id !== null ? 'race_day' : 'race_series',
    raceDaySlug: r.race_day_slug, onDate: r.on_date,
    venueNameEn: r.venue_name_en, venueNameJa: r.venue_name_ja,
    seriesNameEn: r.series_name_en, seriesNameJa: r.series_name_ja,
  }));
}
